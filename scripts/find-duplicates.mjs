import dotenv from 'dotenv';
dotenv.config({ path: '.env.local' });
dotenv.config();

import { createClient } from '@supabase/supabase-js';
import { S3Client, ListObjectsV2Command } from '@aws-sdk/client-s3';
import { writeFileSync } from 'node:fs';
import assert from 'node:assert';

assert(process.env.AWS_REGION, 'AWS_REGION must be set');
assert(process.env.AWS_S3_BUCKET_NAME, 'AWS_S3_BUCKET_NAME must be set');
assert(process.env.NEXT_PUBLIC_SUPABASE_URL, 'NEXT_PUBLIC_SUPABASE_URL must be set');
assert(process.env.SUPABASE_SERVICE_ROLE_KEY, 'SUPABASE_SERVICE_ROLE_KEY must be set');

const supabase = createClient(
  process.env.NEXT_PUBLIC_SUPABASE_URL,
  process.env.SUPABASE_SERVICE_ROLE_KEY
);
const s3 = new S3Client({ region: process.env.AWS_REGION });
const S3_BUCKET = process.env.AWS_S3_BUCKET_NAME;

const eventId = process.argv[2];
if (!eventId) {
  console.error('Usage: node scripts/find-duplicates.mjs <event-id>');
  process.exit(1);
}

const { data: event, error: eventErr } = await supabase
  .from('events')
  .select('id, name, photo_count')
  .eq('id', eventId)
  .single();
if (eventErr || !event) {
  console.error(`Event ${eventId} not found`);
  process.exit(1);
}

console.log(`Event: ${event.name} (${eventId})`);
console.log(`photo_count column: ${event.photo_count}`);

// 1. List S3 originals + ETags. ETag for single-PUT objects is MD5 of the
// content; multipart ETags contain a hyphen and we skip those for safety.
console.log('\nListing S3 originals + ETags...');
const s3Map = new Map(); // s3_key -> { etag, size }
let token;
do {
  const res = await s3.send(new ListObjectsV2Command({
    Bucket: S3_BUCKET,
    Prefix: `events/${eventId}/`,
    ContinuationToken: token,
  }));
  for (const obj of res.Contents || []) {
    const etag = (obj.ETag || '').replace(/^"|"$/g, '');
    s3Map.set(obj.Key, { etag, size: obj.Size });
  }
  token = res.NextContinuationToken;
  process.stdout.write(`  ${s3Map.size} objects listed\r`);
} while (token);
console.log(`  ${s3Map.size} objects listed`);

// 2. Fetch all photos rows for this event using keyset pagination on
//    (created_at, id) — matches idx_photos_event_created_cursor so each
//    page is O(log n + PAGE) regardless of depth. OFFSET-based pagination
//    via .range() hit the Supabase 8s statement_timeout at depth ~80k.
console.log('\nFetching photos rows...');
const dbRows = [];
const PAGE = 500;
let lastCreatedAt = null;
let lastId = null;
while (true) {
  let q = supabase
    .from('photos')
    .select('id, s3_key, created_at, processing_status')
    .eq('event_id', eventId)
    .order('created_at', { ascending: true })
    .order('id', { ascending: true })
    .limit(PAGE);
  if (lastCreatedAt !== null) {
    q = q.or(
      `created_at.gt."${lastCreatedAt}",and(created_at.eq."${lastCreatedAt}",id.gt.${lastId})`
    );
  }
  const { data, error } = await q;
  if (error) { console.error(error); process.exit(1); }
  if (!data || data.length === 0) break;
  dbRows.push(...data);
  const last = data[data.length - 1];
  lastCreatedAt = last.created_at;
  lastId = last.id;
  process.stdout.write(`  ${dbRows.length} rows fetched\r`);
  if (data.length < PAGE) break;
}
console.log(`  ${dbRows.length} DB rows`);

// 3. Group by ETag. Skip rows whose S3 object is missing or multipart.
const etagGroups = new Map();
let missingS3 = 0;
let multipart = 0;
for (const row of dbRows) {
  const info = s3Map.get(row.s3_key);
  if (!info) { missingS3++; continue; }
  if (info.etag.includes('-')) { multipart++; continue; }
  if (!etagGroups.has(info.etag)) etagGroups.set(info.etag, []);
  etagGroups.get(info.etag).push({ ...row, size: info.size });
}

// 4. Within each duplicate group, keep oldest by created_at, delete the rest.
const toDelete = [];
let dupeGroups = 0;
let bytesFreed = 0;
for (const [etag, group] of etagGroups) {
  if (group.length <= 1) continue;
  dupeGroups++;
  group.sort((a, b) => a.created_at.localeCompare(b.created_at));
  const [keep, ...dupes] = group;
  for (const d of dupes) {
    toDelete.push({
      photoId: d.id,
      s3Key: d.s3_key,
      thumbKey: d.s3_key.replace(/^events\//, 'thumbnails/'),
      displayKey: d.s3_key.replace(/^events\//, 'display/'),
      etag,
      sizeBytes: d.size,
      keptPhotoId: keep.id,
      processingStatus: d.processing_status,
    });
    bytesFreed += d.size;
  }
}

// 5. Bulk-fetch Rekognition face_ids for to-delete photos.
//    Batch is 100 IDs per .in() call: each UUID + URL encoding is ~40 chars,
//    so 100 stays well under PostgREST's 16KB header limit. 500 overflowed.
console.log('\nLooking up Rekognition face_ids for duplicates...');
const photoIds = toDelete.map((d) => d.photoId);
const faceMap = new Map();
const FM_PAGE = 100;
for (let i = 0; i < photoIds.length; i += FM_PAGE) {
  const slice = photoIds.slice(i, i + FM_PAGE);
  const { data, error } = await supabase
    .from('face_mappings')
    .select('photo_id, face_id')
    .in('photo_id', slice);
  if (error) { console.error(error); process.exit(1); }
  for (const fm of data || []) {
    if (!faceMap.has(fm.photo_id)) faceMap.set(fm.photo_id, []);
    faceMap.get(fm.photo_id).push(fm.face_id);
  }
  if ((i / FM_PAGE) % 50 === 0) {
    process.stdout.write(`  ${Math.min(i + FM_PAGE, photoIds.length)}/${photoIds.length} photos checked\r`);
  }
}
console.log(`  ${photoIds.length}/${photoIds.length} photos checked`);
let totalFaces = 0;
for (const d of toDelete) {
  d.faceIds = faceMap.get(d.photoId) || [];
  totalFaces += d.faceIds.length;
}

// 6. Report.
console.log('\n=== Duplicate Report ===');
console.log(`Event:                ${event.name}`);
console.log(`DB rows:              ${dbRows.length}`);
console.log(`S3 originals matched: ${dbRows.length - missingS3 - multipart}`);
console.log(`Missing from S3:      ${missingS3}  (orphans, ignored)`);
console.log(`Multipart (skipped):  ${multipart}`);
console.log(`Duplicate groups:     ${dupeGroups}`);
console.log(`Photos to delete:     ${toDelete.length}`);
console.log(`Rekog faces to del:   ${totalFaces}`);
console.log(`S3 bytes to free:     ${(bytesFreed / 1024 / 1024).toFixed(1)} MB`);

// 7. Write the deletion plan.
const outFile = `duplicates-${eventId}.json`;
writeFileSync(outFile, JSON.stringify({
  eventId,
  eventName: event.name,
  generatedAt: new Date().toISOString(),
  totalGroups: dupeGroups,
  toDelete,
}, null, 2));
console.log(`\nDeletion plan written to ${outFile}`);
console.log('Review the file, then run:');
console.log(`  node scripts/delete-duplicates.mjs ${outFile} --apply`);
