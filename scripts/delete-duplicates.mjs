import dotenv from 'dotenv';
dotenv.config({ path: '.env.local' });
dotenv.config();

import { createClient } from '@supabase/supabase-js';
import { S3Client, DeleteObjectCommand } from '@aws-sdk/client-s3';
import { RekognitionClient, DeleteFacesCommand } from '@aws-sdk/client-rekognition';
import { readFileSync } from 'node:fs';
import assert from 'node:assert';

assert(process.env.AWS_REGION, 'AWS_REGION must be set');
assert(process.env.AWS_S3_BUCKET_NAME, 'AWS_S3_BUCKET_NAME must be set');
assert(process.env.AWS_REKOGNITION_COLLECTION_ID, 'AWS_REKOGNITION_COLLECTION_ID must be set');
assert(process.env.NEXT_PUBLIC_SUPABASE_URL, 'NEXT_PUBLIC_SUPABASE_URL must be set');
assert(process.env.SUPABASE_SERVICE_ROLE_KEY, 'SUPABASE_SERVICE_ROLE_KEY must be set');

const supabase = createClient(
  process.env.NEXT_PUBLIC_SUPABASE_URL,
  process.env.SUPABASE_SERVICE_ROLE_KEY
);
const s3 = new S3Client({ region: process.env.AWS_REGION });
const rekog = new RekognitionClient({ region: process.env.AWS_REGION });
const S3_BUCKET = process.env.AWS_S3_BUCKET_NAME;
const COLLECTION_ID = process.env.AWS_REKOGNITION_COLLECTION_ID;

const inputFile = process.argv[2];
const apply = process.argv.includes('--apply');
if (!inputFile) {
  console.error('Usage: node scripts/delete-duplicates.mjs <duplicates.json> [--apply]');
  process.exit(1);
}

const plan = JSON.parse(readFileSync(inputFile, 'utf8'));
const { eventId, eventName, toDelete } = plan;

const totalFaces = toDelete.reduce((s, d) => s + (d.faceIds?.length || 0), 0);
const totalBytes = toDelete.reduce((s, d) => s + (d.sizeBytes || 0), 0);

console.log(`Event:                ${eventName} (${eventId})`);
console.log(`Photos to delete:     ${toDelete.length}`);
console.log(`Rekog faces to del:   ${totalFaces}`);
console.log(`S3 originals to del:  ${toDelete.length}`);
console.log(`+ thumbnails:         ${toDelete.length}`);
console.log(`+ display images:     ${toDelete.length}`);
console.log(`S3 bytes to free:     ${(totalBytes / 1024 / 1024).toFixed(1)} MB (originals only; thumbs/display extra)`);

if (!apply) {
  console.log('\n--apply NOT set. Exiting without changes.');
  console.log('Re-run with --apply to proceed.');
  process.exit(0);
}

console.log('\n*** APPLYING DELETIONS ***\n');

// Step 1: Rekognition first. If we delete the photos row before Rekognition,
// face_mappings cascade-deletes and we lose the link to the face_ids — leaving
// orphan ghost faces in the collection that match in face search.
const allFaceIds = toDelete.flatMap((d) => d.faceIds || []);
if (allFaceIds.length > 0) {
  console.log(`Deleting ${allFaceIds.length} Rekognition faces...`);
  const REKOG_BATCH = 4000; // DeleteFaces caps at 4096
  let done = 0;
  for (let i = 0; i < allFaceIds.length; i += REKOG_BATCH) {
    const batch = allFaceIds.slice(i, i + REKOG_BATCH);
    try {
      await rekog.send(new DeleteFacesCommand({
        CollectionId: COLLECTION_ID,
        FaceIds: batch,
      }));
      done += batch.length;
    } catch (err) {
      console.error(`  Rekog batch failed (aborting before DB delete to avoid ghost faces): ${err.name}: ${err.message}`);
      process.exit(1);
    }
    console.log(`  ${done}/${allFaceIds.length} faces deleted`);
  }
}

// Step 2: Delete photos rows (cascades to face_mappings).
console.log(`\nDeleting ${toDelete.length} photo rows...`);
const photoIds = toDelete.map((d) => d.photoId);
const DB_BATCH = 500;
let dbDeleted = 0;
for (let i = 0; i < photoIds.length; i += DB_BATCH) {
  const batch = photoIds.slice(i, i + DB_BATCH);
  const { error } = await supabase.from('photos').delete().in('id', batch);
  if (error) {
    console.error(`  DB delete failed at offset ${i}:`, error.message);
    process.exit(1);
  }
  dbDeleted += batch.length;
  console.log(`  ${dbDeleted}/${photoIds.length} DB rows deleted`);
}

// Step 3: Delete S3 objects (original + thumbnail + display) concurrently.
// S3 errors here only orphan blobs — they don't break correctness — so we
// log and continue rather than abort.
console.log(`\nDeleting S3 objects (3 per photo: original, thumbnail, display)...`);
const S3_CONCURRENCY = 25;
let s3Deleted = 0;
let s3Failed = 0;
let s3Idx = 0;

async function deleteOne(key) {
  try {
    await s3.send(new DeleteObjectCommand({ Bucket: S3_BUCKET, Key: key }));
    return true;
  } catch (err) {
    if (err.name === 'NoSuchKey') return true; // already gone, count as success
    console.warn(`  S3 delete failed for ${key}: ${err.name}`);
    return false;
  }
}

async function s3Worker() {
  while (s3Idx < toDelete.length) {
    const i = s3Idx++;
    const d = toDelete[i];
    const results = await Promise.all([
      deleteOne(d.s3Key),
      deleteOne(d.thumbKey),
      deleteOne(d.displayKey),
    ]);
    if (results.every(Boolean)) s3Deleted++;
    else s3Failed++;
    if ((s3Deleted + s3Failed) % 100 === 0) {
      console.log(`  ${s3Deleted}/${toDelete.length} photo blobs deleted (${s3Failed} partial/failed)`);
    }
  }
}

await Promise.all(Array.from({ length: S3_CONCURRENCY }, () => s3Worker()));
console.log(`  ${s3Deleted}/${toDelete.length} photo blobs deleted (${s3Failed} partial/failed)`);

// Step 4: Recompute events.photo_count from the actual DB count. Direct
// UPDATE because the increment_photo_count RPC checks auth.uid() which is
// NULL when called from a service-role client.
console.log('\nRecomputing events.photo_count...');
const { count: actualCount, error: countErr } = await supabase
  .from('photos')
  .select('id', { count: 'exact', head: true })
  .eq('event_id', eventId);
if (countErr) {
  console.warn(`  count query failed: ${countErr.message}`);
} else {
  const { error: updErr } = await supabase
    .from('events')
    .update({ photo_count: actualCount })
    .eq('id', eventId);
  if (updErr) console.warn(`  events.photo_count update failed: ${updErr.message}`);
  else console.log(`  events.photo_count = ${actualCount}`);
}

console.log('\n*** DONE ***');
console.log(`Deleted: ${dbDeleted} DB rows, ${s3Deleted * 3} S3 objects (~3 per photo), ${allFaceIds.length} Rekognition faces`);
