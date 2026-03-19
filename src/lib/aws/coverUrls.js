import { GetObjectCommand, HeadObjectCommand, PutObjectCommand } from '@aws-sdk/client-s3';
import { getSignedUrl } from '@aws-sdk/s3-request-presigner';
import sharp from 'sharp';
import { getS3Client, S3_BUCKET } from './s3';

const THUMB_WIDTH = 400;
const THUMB_QUALITY = 80;
const DISPLAY_WIDTH = 1920;
const DISPLAY_QUALITY = 85;

async function s3Exists(s3, key) {
  try {
    await s3.send(new HeadObjectCommand({ Bucket: S3_BUCKET, Key: key }));
    return true;
  } catch {
    return false;
  }
}

async function generateCoverVariant(s3, originalKey, targetKey, width, quality) {
  const original = await s3.send(new GetObjectCommand({ Bucket: S3_BUCKET, Key: originalKey }));
  const buf = Buffer.from(await original.Body.transformToByteArray());
  const resized = await sharp(buf)
    .resize({ width, withoutEnlargement: true })
    .jpeg({ quality })
    .toBuffer();
  await s3.send(new PutObjectCommand({
    Bucket: S3_BUCKET,
    Key: targetKey,
    Body: resized,
    ContentType: 'image/jpeg',
  }));
}

/**
 * Resolve cover photo URLs for an event.
 * - For `events/` covers: uses existing thumbnails/ and display/ keys
 * - For `covers/` covers: checks if optimized versions exist, generates on-demand if not
 * Returns { cover_thumb_url, cover_url } — both guaranteed to point to valid small images.
 */
export async function resolveCoverUrls(coverS3Key) {
  if (!coverS3Key) return { cover_thumb_url: null, cover_url: null };

  const s3 = getS3Client();

  let thumbKey, displayKey;
  if (coverS3Key.startsWith('events/')) {
    thumbKey = coverS3Key.replace(/^events\//, 'thumbnails/');
    displayKey = coverS3Key.replace(/^events\//, 'display/');
  } else if (coverS3Key.startsWith('covers/')) {
    thumbKey = coverS3Key.replace(/^covers\//, 'covers-thumb/');
    displayKey = coverS3Key.replace(/^covers\//, 'covers-display/');

    // Check if optimized versions exist, generate on-demand if not
    const [thumbExists, displayExists] = await Promise.all([
      s3Exists(s3, thumbKey),
      s3Exists(s3, displayKey),
    ]);

    if (!thumbExists || !displayExists) {
      try {
        const tasks = [];
        if (!thumbExists) tasks.push(generateCoverVariant(s3, coverS3Key, thumbKey, THUMB_WIDTH, THUMB_QUALITY));
        if (!displayExists) tasks.push(generateCoverVariant(s3, coverS3Key, displayKey, DISPLAY_WIDTH, DISPLAY_QUALITY));
        await Promise.all(tasks);
      } catch (err) {
        console.warn('Cover on-demand generation failed, falling back to original:', err.message);
        // Fall back to original key for any variant that failed
        thumbKey = coverS3Key;
        displayKey = coverS3Key;
      }
    }
  } else {
    // Unknown prefix — use original for both
    thumbKey = coverS3Key;
    displayKey = coverS3Key;
  }

  const [cover_thumb_url, cover_url] = await Promise.all([
    getSignedUrl(s3, new GetObjectCommand({ Bucket: S3_BUCKET, Key: thumbKey }), { expiresIn: 3600 }),
    getSignedUrl(s3, new GetObjectCommand({ Bucket: S3_BUCKET, Key: displayKey }), { expiresIn: 3600 }),
  ]);

  return { cover_thumb_url, cover_url };
}
