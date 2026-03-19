/**
 * Generate display-quality images (1920px) for existing photos that don't have one.
 *
 * Usage:
 *   node scripts/generate-display-images.mjs [eventId]
 *
 * If eventId is provided, only processes photos for that event.
 * Otherwise, processes all photos missing display_url.
 *
 * Requires: AWS credentials + SUPABASE env vars in .env.local
 */
import dotenv from 'dotenv';
dotenv.config({ path: '.env.local' });
import { createClient } from '@supabase/supabase-js';
import { S3Client, GetObjectCommand, PutObjectCommand } from '@aws-sdk/client-s3';
import sharp from 'sharp';

const supabase = createClient(
  process.env.NEXT_PUBLIC_SUPABASE_URL,
  process.env.SUPABASE_SERVICE_ROLE_KEY
);

const s3 = new S3Client({
  region: process.env.AWS_REGION || 'ap-southeast-1',
  credentials: {
    accessKeyId: process.env.AWS_ACCESS_KEY_ID,
    secretAccessKey: process.env.AWS_SECRET_ACCESS_KEY,
  },
});

const BUCKET = process.env.AWS_S3_BUCKET_NAME;
const DISPLAY_MAX_WIDTH = 1920;
const DISPLAY_QUALITY = 85;
const CONCURRENCY = 5;

const eventId = process.argv[2];

async function getPhotos() {
  let query = supabase
    .from('photos')
    .select('id, s3_key')
    .is('display_url', null)
    .eq('processing_status', 'done')
    .order('created_at', { ascending: true });

  if (eventId) {
    query = query.eq('event_id', eventId);
  }

  const { data, error } = await query;
  if (error) throw error;
  return data;
}

async function generateDisplay(photo) {
  const { Body } = await s3.send(
    new GetObjectCommand({ Bucket: BUCKET, Key: photo.s3_key })
  );
  const chunks = [];
  for await (const chunk of Body) chunks.push(chunk);
  const buffer = Buffer.concat(chunks);

  const displayBuffer = await sharp(buffer)
    .rotate()
    .resize({ width: DISPLAY_MAX_WIDTH, withoutEnlargement: true })
    .jpeg({ quality: DISPLAY_QUALITY })
    .toBuffer();

  const displayKey = photo.s3_key.replace(/^events\//, 'display/');
  await s3.send(new PutObjectCommand({
    Bucket: BUCKET,
    Key: displayKey,
    Body: displayBuffer,
    ContentType: 'image/jpeg',
    CacheControl: 'public, max-age=31536000, immutable',
  }));

  await supabase
    .from('photos')
    .update({ display_url: displayKey })
    .eq('id', photo.id);

  return displayKey;
}

async function processBatch(photos, startIdx) {
  const batch = photos.slice(startIdx, startIdx + CONCURRENCY);
  const results = await Promise.allSettled(
    batch.map(async (photo, i) => {
      const idx = startIdx + i + 1;
      try {
        const displayKey = await generateDisplay(photo);
        console.log(`[${idx}/${photos.length}] ✓ ${photo.s3_key} → ${displayKey}`);
      } catch (err) {
        console.error(`[${idx}/${photos.length}] ✗ ${photo.s3_key}: ${err.message}`);
      }
    })
  );
  return results;
}

async function main() {
  const photos = await getPhotos();
  console.log(`Found ${photos.length} photos without display images${eventId ? ` in event ${eventId}` : ''}`);

  if (photos.length === 0) {
    console.log('Nothing to do.');
    return;
  }

  let processed = 0;
  for (let i = 0; i < photos.length; i += CONCURRENCY) {
    await processBatch(photos, i);
    processed = Math.min(i + CONCURRENCY, photos.length);
    if (processed < photos.length) {
      console.log(`--- Progress: ${processed}/${photos.length} ---`);
    }
  }

  console.log(`\nDone! Processed ${photos.length} photos.`);
}

main().catch((err) => {
  console.error('Fatal error:', err);
  process.exit(1);
});
