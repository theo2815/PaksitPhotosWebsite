import { API_ROUTES } from '@/constants/apiRoutes';
import { fetchWithRetry } from '@/lib/http/retryFetch';

const PRESIGN_BATCH_SIZE = 500;
// Matches the server cap in /api/upload/complete (lowered from 500 to 200
// when the pre-upload S3 HEAD verification was removed).
const REGISTER_BATCH_SIZE = 200;
// Reduced from 8 to 3 — each hash reads the full file into an ArrayBuffer.
// With 50MB files, 8 concurrent = 400MB browser memory for hashing alone.
const HASH_CONCURRENCY = 3;
// Number of chunks running through hash → presign → register concurrently.
// 2 lets chunk N+1 hash while chunk N is on the network for /presign and
// /complete. The hash semaphore above caps total in-flight hashes.
const PIPELINE_PARALLELISM = 2;
const MAX_UPLOAD_RETRIES = 2;
const RETRY_BASE_DELAY_MS = 1000;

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
 * Batches are sent in parallel (independent of each other).
 * Returns { urls, duplicates }.
 */
export async function getPresignedUrls(eventId, files, fileHashes, { onRetry, signal } = {}) {
  const batches = [];
  for (let i = 0; i < files.length; i += PRESIGN_BATCH_SIZE) {
    batches.push(files.slice(i, i + PRESIGN_BATCH_SIZE));
  }

  const results = await Promise.all(
    batches.map(async (batch) => {
      const payload = batch.map((f) => ({
        name: f.name,
        type: f.type,
        size: f.size,
        hash: fileHashes.get(f),
      }));

      const response = await fetchWithRetry(
        API_ROUTES.UPLOAD_PRESIGN,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ eventId, files: payload }),
        },
        { onRetry, signal }
      );

      const result = await response.json();
      if (!response.ok) throw new Error(result.error?.message || 'Failed to get presigned URLs');
      return result;
    })
  );

  return {
    urls: results.flatMap((r) => r.urls),
    duplicates: results.flatMap((r) => r.duplicates || []),
  };
}

/**
 * Register photos in the database BEFORE uploading to S3.
 * This ensures Lambda can find DB rows when S3 ObjectCreated triggers fire.
 * Batches are sent in parallel (each batch is an independent insert).
 */
async function registerPhotos(eventId, presignedUrls, { onRetry, signal } = {}) {
  const batches = [];
  for (let i = 0; i < presignedUrls.length; i += REGISTER_BATCH_SIZE) {
    batches.push(presignedUrls.slice(i, i + REGISTER_BATCH_SIZE));
  }

  const results = await Promise.all(
    batches.map(async (batch) => {
      const files = batch.map((u) => ({
        s3Key: u.s3Key,
        filename: u.filename,
        hash: u.hash,
      }));

      const response = await fetchWithRetry(
        API_ROUTES.UPLOAD_COMPLETE,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ eventId, files }),
        },
        { onRetry, signal }
      );

      const result = await response.json();
      if (!response.ok) throw new Error(result.error?.message || 'Failed to register photos');
      return result.inserted;
    })
  );

  return results.reduce((sum, n) => sum + n, 0);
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
 * Upload a single file with automatic retry on transient failures.
 * Retries up to MAX_UPLOAD_RETRIES times with exponential backoff.
 */
async function uploadFileWithRetry(uploadUrl, file, contentType, onProgress, signal) {
  let lastError;
  for (let attempt = 0; attempt <= MAX_UPLOAD_RETRIES; attempt++) {
    try {
      if (signal?.aborted) throw new Error('Upload cancelled');
      await uploadFileToS3(uploadUrl, file, contentType, onProgress);
      return; // success
    } catch (error) {
      lastError = error;
      // Don't retry user-initiated cancellations
      if (error.message === 'Upload cancelled' || signal?.aborted) throw error;
      if (attempt < MAX_UPLOAD_RETRIES) {
        const delay = RETRY_BASE_DELAY_MS * Math.pow(2, attempt);
        await new Promise((r) => setTimeout(r, delay));
        onProgress?.(0); // reset progress bar for retry
      }
    }
  }
  throw lastError;
}

/**
 * Register uploaded files in the database as 'pending'.
 * Face indexing happens asynchronously via S3 -> SQS -> Lambda.
 * Returns { inserted, total, message }.
 */
export async function markUploadComplete(eventId, files, { onRetry, signal } = {}) {
  const response = await fetchWithRetry(
    API_ROUTES.UPLOAD_COMPLETE,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ eventId, files }),
    },
    { onRetry, signal }
  );

  const result = await response.json();
  if (!response.ok) throw new Error(result.error?.message || 'Failed to register photos');
  return result;
}

/**
 * Bounded async queue. push() is non-blocking; pull() awaits when empty.
 * close() drains all pending pulls with `undefined` so workers exit cleanly.
 */
function createAsyncQueue() {
  const items = [];
  const waiters = [];
  let closed = false;

  return {
    push(item) {
      if (closed) return;
      const waiter = waiters.shift();
      if (waiter) waiter(item);
      else items.push(item);
    },
    pull() {
      if (items.length > 0) return Promise.resolve(items.shift());
      if (closed) return Promise.resolve(undefined);
      return new Promise((resolve) => waiters.push(resolve));
    },
    close() {
      if (closed) return;
      closed = true;
      while (waiters.length > 0) waiters.shift()(undefined);
    },
  };
}

/**
 * Orchestrate batch upload as a 3-stage pipeline:
 *
 *   [files] → HASH workers (semaphore-capped at HASH_CONCURRENCY)
 *           → CHUNK pipeline (presign + register, PIPELINE_PARALLELISM in flight)
 *           → PUT QUEUE → PUT workers (concurrency) → S3
 *
 * Hashing is unconditional — every file gets a SHA-256 hash so the server-side
 * (event_id, file_hash) UNIQUE index is the authoritative dedup mechanism.
 * In-batch dedup runs per chunk; cross-chunk content dupes are caught by the
 * server's hash check in /presign and DB-precheck in /complete.
 *
 * The crucial property is that the first PUTs start as soon as the FIRST chunk
 * has finished hash + presign + register — earlier chunks upload to S3 while
 * later chunks are still being hashed. This avoids the multi-minute "upload
 * stalled at 0%" pause that the previous all-hash-then-all-upload barrier had
 * for 10k+ batches.
 *
 * @param {string} eventId
 * @param {File[]} files
 * @param {Object} options
 * @param {number} options.concurrency - max concurrent S3 PUTs (default 20)
 * @param {Function} options.onFileProgress - (originalIndex, progress) callback
 * @param {Function} options.onFileComplete - (originalIndex) callback
 * @param {Function} options.onFileFailed - (originalIndex, error) callback
 * @param {Function} options.onDuplicatesFound - (filenames[]) — dupes already in this event
 * @param {Function} options.onDuplicatesInBatch - (filenames[]) — same content duped within this selection
 * @param {Function} options.onHashProgress - (done, total) callback
 * @param {Function} options.onRetry - ({ attempt, totalAttempts, delayMs, reason }) fired when /presign or /complete is retried
 * @param {AbortSignal} options.signal - abort signal to cancel uploads
 * @returns {Promise<{ uploaded: Object[], failed: Object[], duplicates: Object[], registered: number }>}
 */
export async function uploadBatch(eventId, files, options = {}) {
  const {
    concurrency = 20,
    onFileProgress,
    onFileComplete,
    onFileFailed,
    onDuplicatesFound,
    onDuplicatesInBatch,
    onHashProgress,
    onRetry,
    signal,
  } = options;

  const totalFiles = files.length;
  if (totalFiles === 0) {
    return { uploaded: [], failed: [], duplicates: [], registered: 0 };
  }

  onHashProgress?.(0, totalFiles);

  // Split into independently-processable chunks. Each chunk carries its
  // originalIndex through the pipeline so the caller's per-file UI state
  // (progress, status) stays in sync with the original `files` array.
  const chunks = [];
  for (let i = 0; i < totalFiles; i += PRESIGN_BATCH_SIZE) {
    const entries = [];
    for (let j = i; j < Math.min(i + PRESIGN_BATCH_SIZE, totalFiles); j++) {
      entries.push({ file: files[j], originalIndex: j, hash: null });
    }
    chunks.push(entries);
  }

  // Global hash semaphore — caps concurrent in-memory ArrayBuffers across
  // all chunks regardless of PIPELINE_PARALLELISM. Each acquire holds at
  // most one file's bytes resident.
  let hashAvailable = HASH_CONCURRENCY;
  const hashWaiters = [];
  function acquireHashSlot() {
    if (hashAvailable > 0) {
      hashAvailable--;
      return Promise.resolve();
    }
    return new Promise((resolve) => hashWaiters.push(resolve));
  }
  function releaseHashSlot() {
    const next = hashWaiters.shift();
    if (next) next();
    else hashAvailable++;
  }

  let hashesDone = 0;

  // Shared state across chunks
  const putQueue = createAsyncQueue();
  const allDuplicates = [];
  let totalRegistered = 0;

  async function processChunk(chunkEntries) {
    // Hash entries with the global semaphore. We check abort BEFORE acquire
    // and after, so cancellation during a long hash queue exits promptly
    // once the in-flight hashes (max HASH_CONCURRENCY) finish.
    await Promise.all(
      chunkEntries.map(async (entry) => {
        if (signal?.aborted) throw new Error('Upload cancelled');
        await acquireHashSlot();
        try {
          if (signal?.aborted) throw new Error('Upload cancelled');
          entry.hash = await hashFile(entry.file);
        } finally {
          releaseHashSlot();
        }
        hashesDone++;
        onHashProgress?.(hashesDone, totalFiles);
      })
    );

    if (signal?.aborted) throw new Error('Upload cancelled');

    // In-chunk content dedup: drops "same bytes, different mtime/filename"
    // dupes within this 500-file slice. Cross-chunk dupes (rare) are caught
    // by the server via the (event_id, file_hash) UNIQUE index and the
    // /complete route's DB-precheck.
    const seenHashes = new Set();
    const survivors = [];
    const inBatchDupes = [];
    for (const entry of chunkEntries) {
      if (seenHashes.has(entry.hash)) {
        inBatchDupes.push(entry.file.name);
        continue;
      }
      seenHashes.add(entry.hash);
      survivors.push(entry);
    }
    if (inBatchDupes.length > 0) onDuplicatesInBatch?.(inBatchDupes);

    if (survivors.length === 0) return;

    const survivorFiles = survivors.map((e) => e.file);
    const fileHashesMap = new Map(survivors.map((e) => [e.file, e.hash]));

    const { urls, duplicates } = await getPresignedUrls(eventId, survivorFiles, fileHashesMap, { onRetry, signal });

    if (duplicates.length > 0) {
      allDuplicates.push(...duplicates);
      onDuplicatesFound?.(duplicates.map((d) => d.filename));
    }

    if (urls.length === 0) return;

    const registered = await registerPhotos(eventId, urls, { onRetry, signal });
    totalRegistered += registered;

    // Map each presigned URL back to its source entry by hash, tracking used
    // entries so two identical-hash files don't both bind to the same URL.
    const hashToEntries = new Map();
    for (const entry of survivors) {
      if (!hashToEntries.has(entry.hash)) hashToEntries.set(entry.hash, []);
      hashToEntries.get(entry.hash).push(entry);
    }
    const usedIndices = new Set();
    for (const urlInfo of urls) {
      const candidates = hashToEntries.get(urlInfo.hash) || [];
      const match = candidates.find((c) => !usedIndices.has(c.originalIndex));
      if (match) {
        usedIndices.add(match.originalIndex);
        putQueue.push({ urlInfo, file: match.file, originalIndex: match.originalIndex });
      }
    }
  }

  // Pipeline workers: hash + presign + register chunks with bounded
  // parallelism. While chunk N is on the network for /presign + /complete,
  // chunk N+1 can be hashing.
  let chunkCursor = 0;
  const pipelineWorkers = Array.from(
    { length: Math.min(PIPELINE_PARALLELISM, chunks.length) },
    async () => {
      while (chunkCursor < chunks.length) {
        if (signal?.aborted) throw new Error('Upload cancelled');
        const idx = chunkCursor++;
        await processChunk(chunks[idx]);
      }
    }
  );

  // PUT workers: drain the shared queue and upload to S3 concurrently with
  // the pipeline.
  const uploaded = [];
  const failed = [];

  const putWorkers = Array.from({ length: concurrency }, async () => {
    for (;;) {
      const item = await putQueue.pull();
      if (!item) return; // queue closed and drained
      if (signal?.aborted) return;

      try {
        await uploadFileWithRetry(
          item.urlInfo.uploadUrl,
          item.file,
          item.urlInfo.contentType,
          (progress) => onFileProgress?.(item.originalIndex, progress),
          signal
        );
        uploaded.push({ s3Key: item.urlInfo.s3Key, filename: item.urlInfo.filename });
        onFileComplete?.(item.originalIndex);
      } catch (error) {
        failed.push({ filename: item.urlInfo.filename, error: error.message });
        onFileFailed?.(item.originalIndex, error);
      }
    }
  });

  // When the pipeline finishes (success or failure), close the PUT queue so
  // PUT workers can drain and exit. Errors are captured and re-thrown after
  // PUT workers have unwound, to avoid leaving them stranded on a pull().
  let pipelineError = null;
  const pipelineDone = Promise.all(pipelineWorkers)
    .catch((err) => { pipelineError = err; })
    .finally(() => putQueue.close());

  await Promise.all([pipelineDone, ...putWorkers]);

  if (pipelineError) throw pipelineError;

  return { uploaded, failed, duplicates: allDuplicates, registered: totalRegistered };
}
