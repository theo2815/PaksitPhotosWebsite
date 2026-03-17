import { API_ROUTES } from '@/constants/apiRoutes';

const PRESIGN_BATCH_SIZE = 500;
const REGISTER_BATCH_SIZE = 500;

/**
 * Compute SHA-256 hash of a File using the Web Crypto API.
 * Returns a hex-encoded string.
 */
export async function hashFile(file) {
  const buffer = await file.arrayBuffer();
  const hashBuffer = await crypto.subtle.digest('SHA-256', buffer);
  const hashArray = Array.from(new Uint8Array(hashBuffer));
  return hashArray.map((b) => b.toString(16).padStart(2, '0')).join('');
}

/**
 * Compute SHA-256 hashes for an array of Files in parallel.
 * Returns a Map<File, string>.
 */
export async function hashFiles(files) {
  const entries = await Promise.all(
    files.map(async (file) => {
      const hash = await hashFile(file);
      return [file, hash];
    })
  );
  return new Map(entries);
}

/**
 * Request presigned S3 PUT URLs for a batch of files.
 * Sends file hashes so the server can detect duplicates.
 * Returns { urls, duplicates }.
 */
export async function getPresignedUrls(eventId, files, fileHashes) {
  const allUrls = [];
  const allDuplicates = [];

  for (let i = 0; i < files.length; i += PRESIGN_BATCH_SIZE) {
    const batch = files.slice(i, i + PRESIGN_BATCH_SIZE);
    const payload = batch.map((f) => ({
      name: f.name,
      type: f.type,
      hash: fileHashes?.get(f) || null,
    }));

    const response = await fetch(API_ROUTES.UPLOAD_PRESIGN, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ eventId, files: payload }),
    });

    const result = await response.json();
    if (!response.ok) throw new Error(result.error?.message || 'Failed to get presigned URLs');
    allUrls.push(...result.urls);
    if (result.duplicates?.length) allDuplicates.push(...result.duplicates);
  }

  return { urls: allUrls, duplicates: allDuplicates };
}

/**
 * Register photos in the database BEFORE uploading to S3.
 * This ensures Lambda can find DB rows when S3 ObjectCreated triggers fire.
 * Chunks into batches of 500 to handle large uploads.
 */
async function registerPhotos(eventId, presignedUrls) {
  let totalInserted = 0;

  for (let i = 0; i < presignedUrls.length; i += REGISTER_BATCH_SIZE) {
    const batch = presignedUrls.slice(i, i + REGISTER_BATCH_SIZE);
    const files = batch.map((u) => ({
      s3Key: u.s3Key,
      filename: u.filename,
      hash: u.hash || null,
    }));

    const response = await fetch(API_ROUTES.UPLOAD_COMPLETE, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ eventId, files }),
    });

    const result = await response.json();
    if (!response.ok) throw new Error(result.error?.message || 'Failed to register photos');
    totalInserted += result.inserted;
  }

  return totalInserted;
}

/**
 * Upload a single file to S3 via presigned URL.
 * Uses XMLHttpRequest for upload progress tracking.
 * Returns a promise that resolves when upload completes.
 */
export function uploadFileToS3(uploadUrl, file, contentType, onProgress) {
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();

    xhr.upload.addEventListener('progress', (e) => {
      if (e.lengthComputable && onProgress) {
        onProgress(e.loaded / e.total);
      }
    });

    xhr.addEventListener('load', () => {
      if (xhr.status >= 200 && xhr.status < 300) {
        resolve();
      } else {
        reject(new Error(`S3 upload failed with status ${xhr.status}`));
      }
    });

    xhr.addEventListener('error', () => reject(new Error('Network error during upload')));
    xhr.addEventListener('abort', () => reject(new Error('Upload cancelled')));

    xhr.open('PUT', uploadUrl);
    xhr.setRequestHeader('Content-Type', contentType);
    xhr.send(file);
  });
}

/**
 * Register uploaded files in the database as 'pending'.
 * Face indexing happens asynchronously via S3 -> SQS -> Lambda.
 * Returns { inserted, total, message }.
 */
export async function markUploadComplete(eventId, files) {
  const response = await fetch(API_ROUTES.UPLOAD_COMPLETE, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ eventId, files }),
  });

  const result = await response.json();
  if (!response.ok) throw new Error(result.error?.message || 'Failed to register photos');
  return result;
}

/**
 * Orchestrate batch upload with concurrency control and duplicate detection.
 * 1. Hash all files (SHA-256) for duplicate detection
 * 2. Request presigned URLs (server checks for existing hashes in event)
 * 3. Register non-duplicate photos in DB
 * 4. Upload to S3 concurrently
 *
 * @param {string} eventId
 * @param {File[]} files
 * @param {Object} options
 * @param {number} options.concurrency - max concurrent uploads (default 10)
 * @param {Function} options.onFileProgress - (fileIndex, progress) callback
 * @param {Function} options.onFileComplete - (fileIndex) callback
 * @param {Function} options.onFileFailed - (fileIndex, error) callback
 * @param {Function} options.onDuplicatesFound - (duplicateFilenames[]) callback
 * @param {Function} options.onHashProgress - (done, total) callback
 * @param {AbortSignal} options.signal - abort signal to cancel uploads
 * @returns {Promise<{ uploaded: Object[], failed: Object[], duplicates: Object[], registered: number }>}
 */
export async function uploadBatch(eventId, files, options = {}) {
  const {
    concurrency = 10,
    onFileProgress,
    onFileComplete,
    onFileFailed,
    onDuplicatesFound,
    onHashProgress,
    signal,
  } = options;

  // Step 1: Compute SHA-256 hashes for all files (parallel with progress)
  onHashProgress?.(0, files.length);
  const fileHashes = new Map();
  let hashDone = 0;
  const HASH_CONCURRENCY = 4;

  async function hashWorker(queue) {
    while (queue.length > 0) {
      if (signal?.aborted) throw new Error('Upload cancelled');
      const file = queue.pop();
      const hash = await hashFile(file);
      fileHashes.set(file, hash);
      hashDone++;
      onHashProgress?.(hashDone, files.length);
    }
  }

  const hashQueue = [...files];
  const hashWorkers = Array.from(
    { length: Math.min(HASH_CONCURRENCY, files.length) },
    () => hashWorker(hashQueue)
  );
  await Promise.all(hashWorkers);

  // Step 2: Get presigned URLs (server filters out duplicates)
  const { urls: presignedUrls, duplicates } = await getPresignedUrls(eventId, files, fileHashes);

  // Notify caller about duplicates
  if (duplicates.length > 0) {
    onDuplicatesFound?.(duplicates.map((d) => d.filename));
  }

  if (presignedUrls.length === 0) {
    return { uploaded: [], failed: [], duplicates, registered: 0 };
  }

  // Build a map of filename → original file index for progress callbacks
  // Use hash to reliably match presigned URLs back to File objects (handles duplicate names)
  const hashToFiles = new Map();
  files.forEach((f, i) => {
    const hash = fileHashes.get(f);
    if (!hashToFiles.has(hash)) hashToFiles.set(hash, []);
    hashToFiles.get(hash).push({ file: f, index: i });
  });

  // Map presigned URLs back to their original File objects
  const urlFileMap = [];
  const usedIndices = new Set();
  for (const urlInfo of presignedUrls) {
    const candidates = hashToFiles.get(urlInfo.hash) || [];
    const match = candidates.find((c) => !usedIndices.has(c.index));
    if (match) {
      usedIndices.add(match.index);
      urlFileMap.push({ urlInfo, file: match.file, originalIndex: match.index });
    } else {
      // Fallback: match by filename for files without hashes
      const idx = files.findIndex((f, i) => f.name === urlInfo.filename && !usedIndices.has(i));
      if (idx !== -1) {
        usedIndices.add(idx);
        urlFileMap.push({ urlInfo, file: files[idx], originalIndex: idx });
      }
    }
  }

  // Step 3: Register all non-duplicate photos in DB BEFORE uploading to S3
  const registered = await registerPhotos(eventId, presignedUrls);

  // Step 4: Upload to S3 concurrently
  const uploaded = [];
  const failed = [];
  let currentIndex = 0;

  async function uploadNext() {
    while (currentIndex < urlFileMap.length) {
      if (signal?.aborted) return;

      const idx = currentIndex++;
      const { urlInfo, file, originalIndex } = urlFileMap[idx];

      try {
        await uploadFileToS3(
          urlInfo.uploadUrl,
          file,
          urlInfo.contentType,
          (progress) => onFileProgress?.(originalIndex, progress)
        );
        uploaded.push({ s3Key: urlInfo.s3Key, filename: urlInfo.filename });
        onFileComplete?.(originalIndex);
      } catch (error) {
        failed.push({ filename: urlInfo.filename, error: error.message });
        onFileFailed?.(originalIndex, error);
      }
    }
  }

  const workers = Array.from(
    { length: Math.min(concurrency, urlFileMap.length) },
    () => uploadNext()
  );
  await Promise.all(workers);

  return { uploaded, failed, duplicates, registered };
}
