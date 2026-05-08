/**
 * Smart download utility — all downloads use pre-signed S3 URLs
 * with hidden iframes for browser-native downloads. No fetch() to S3,
 * so no CORS configuration needed.
 *
 * Why iframes? Browsers block multiple programmatic <a> clicks as
 * pop-up spam (only 1 file downloads). Hidden iframes each create an
 * independent browsing context — the browser processes every download.
 * This is the same technique Google Drive / Dropbox use.
 *
 * Flow: 1 API call for presigned URLs → hidden iframes → browser
 * downloads directly from S3.
 */

const BATCH_SIZE = 12;      // iframes per batch (was 4 — ~3x faster for bulk downloads)
const STAGGER_MS = 100;     // delay between individual iframe injections (was 300ms)
const BATCH_GAP_MS = 800;   // pause between batches (was 2000ms)
const IFRAME_CLEANUP_MS = 15_000; // remove iframes after 15s (was 60s — reduces memory pressure)

/**
 * @param {Array<{s3_key: string, id: string}>} photos
 * @param {object} opts
 * @param {(p: {phase: string, current: number, total: number}) => void} opts.onProgress
 * @param {AbortSignal} [opts.signal]
 * @param {string} [opts.label] - Optional custom filename prefix (e.g. customer name)
 * @param {string} [opts.presignUrl] - Optional override for the presign endpoint (defaults to /api/photos/download/presign)
 * @returns {Promise<{success: number, failed: number, total: number}>}
 */
export async function downloadPhotos(photos, opts = {}) {
  const { onProgress, signal, label, presignUrl = '/api/photos/download/presign' } = opts;
  const total = photos.length;

  if (total === 0) return { success: 0, failed: 0, total: 0 };

  // Step 1: Get presigned URLs in a single API call
  onProgress?.({ phase: 'preparing', current: 0, total });

  const keys = photos.map((p) => p.s3_key);
  const resp = await fetch(presignUrl, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ keys, ...(label && { label }) }),
    signal,
  });

  if (!resp.ok) {
    const err = await resp.json().catch(() => ({}));
    throw new Error(err.error?.message || 'Failed to prepare downloads');
  }

  const { urls } = await resp.json();

  // Step 2: Trigger downloads via hidden iframes
  // Each iframe is an independent browsing context — browsers don't
  // block them like they block multiple anchor clicks.
  onProgress?.({ phase: 'downloading', current: 0, total });
  let triggered = 0;
  const iframes = [];

  for (let batchStart = 0; batchStart < urls.length; batchStart += BATCH_SIZE) {
    if (signal?.aborted) {
      cleanupIframes(iframes);
      throw new DOMException('Aborted', 'AbortError');
    }

    const batch = urls.slice(batchStart, batchStart + BATCH_SIZE);

    for (const entry of batch) {
      iframes.push(triggerIframeDownload(entry.url));
      triggered++;
      onProgress?.({ phase: 'downloading', current: triggered, total });

      // Stagger between iframe injections
      if (triggered < urls.length) {
        await sleep(STAGGER_MS);
      }
    }

    // Pause between batches for browser to process
    if (batchStart + BATCH_SIZE < urls.length) {
      await sleep(BATCH_GAP_MS);
    }
  }

  // Clean up iframes after files have had time to start downloading
  setTimeout(() => cleanupIframes(iframes), IFRAME_CLEANUP_MS);

  onProgress?.({ phase: 'done', current: total, total });
  return { success: total, failed: 0, total };
}

export function formatBytes(bytes) {
  if (bytes === 0) return '0 B';
  const units = ['B', 'KB', 'MB', 'GB'];
  const i = Math.min(Math.floor(Math.log(bytes) / Math.log(1024)), units.length - 1);
  const value = bytes / Math.pow(1024, i);
  return `${value.toFixed(i === 0 ? 0 : 1)} ${units[i]}`;
}

/* ── Helpers ──────────────────────────────────────────────────────── */

/**
 * Trigger a download using a hidden iframe. The iframe navigates to
 * the presigned S3 URL, which returns Content-Disposition: attachment,
 * causing the browser to save the file. Each iframe is an independent
 * context, so browsers don't block bulk downloads.
 */
function triggerIframeDownload(url) {
  const iframe = document.createElement('iframe');
  iframe.style.display = 'none';
  iframe.src = url;
  document.body.appendChild(iframe);
  return iframe;
}

function cleanupIframes(iframes) {
  for (const iframe of iframes) {
    try { iframe.remove(); } catch { /* already removed */ }
  }
  iframes.length = 0;
}

function sleep(ms) {
  return new Promise((r) => setTimeout(r, ms));
}
