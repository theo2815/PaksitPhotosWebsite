import { GetObjectCommand } from '@aws-sdk/client-s3';
import { getSignedUrl } from '@aws-sdk/s3-request-presigner';
import { S3_BUCKET } from './s3';

// Module-level cache, scoped to a single Lambda instance.
// Keys are `${s3Key}:${windowSlot}`; entries auto-purge when the slot rolls over.
// LRU evicts the oldest entry once the size cap is reached.
const urlCache = new Map();
let lastWindowSlot = 0;
const MAX_ENTRIES = 5000;
const WINDOW_MS = 1_800_000; // 30 minutes — matches the default 1h presign expiry / 2

function currentWindowSlot() {
  return Math.floor(Date.now() / WINDOW_MS);
}

/**
 * Return a presigned GET URL for `key`, reusing a cached value when one exists
 * for the current 30-minute window. Cache is per-Lambda-instance.
 */
export async function getCachedSignedUrl(s3, key, { expiresIn = 3600 } = {}) {
  const windowSlot = currentWindowSlot();
  if (windowSlot !== lastWindowSlot) {
    urlCache.clear();
    lastWindowSlot = windowSlot;
  }
  const cacheKey = `${key}:${windowSlot}`;
  if (urlCache.has(cacheKey)) return urlCache.get(cacheKey);

  const url = await getSignedUrl(
    s3,
    new GetObjectCommand({ Bucket: S3_BUCKET, Key: key }),
    { expiresIn }
  );
  urlCache.set(cacheKey, url);

  if (urlCache.size > MAX_ENTRIES) {
    const oldest = urlCache.keys().next().value;
    urlCache.delete(oldest);
  }
  return url;
}
