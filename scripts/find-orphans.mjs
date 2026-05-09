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
  console.error('Usage: node scripts/find-orphans.mjs <event-id>');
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

// 1. List S3 originals — we only need the key set, not ETags.
console.log('\nListing S3 originals...');
const s3Keys = new Set();
let token;
do {
  const res = await s3.send(new ListObjectsV2Command({
    Bucket: S3_BUCKET,
    Prefix: `events/${eventId}/`,
    ContinuationToken: token,
  }));
  for (const obj of res.Contents || []) s3Keys.add(obj.Key);
  token = res.NextContinuationToken;
  process.stdout.write(`  ${s3Keys.size} objects listed\r`);
} while (token);
console.log(`  ${s3Keys.size} objects listed`);

// 2. Fetch all photos rows for this event using keyset pagination.
console.log('\nFetching photos rows...');
const dbRows = [];
const PAGE = 500;
let lastCreatedAt = null;
let lastId = null;
while (true) {
  let q = supabase
    .from('photos')
    .select('id, s3_key, created_at, processing_status, face_count')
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

// 3. Identify orphans: DB rows whose s3_key is not in the S3 listing.
//    Filter to:
//      - processing_status IN ('pending', 'failed') — never reached 'done'
//      - created_at older than 1 hour — avoid racing with in-flight uploads
//        (presigned PUT URLs have a 30-minute TTL; 1h is the safe margin)
const oneHourAgo = new Date(Date.now() - 60 * 60 * 1000).toISOString();
const orphans = [];
let liveButOld = 0;
let recent = 0;
let unexpected = 0;
for (const row of dbRows) {
  if (s3Keys.has(row.s3_key)) continue;
  if (row.created_at >= oneHourAgo) { recent++; continue; }
  if (row.processing_status !== 'pending' && row.processing_status !== 'failed') {
    unexpected++;
    continue;
  }
  if (row.face_count > 0) {
    // Should never happen — face_count > 0 implies Lambda processed the file,
    // which requires the S3 object to have existed at some point. Flag and skip.
    unexpected++;
    continue;
  }
  orphans.push({
    photoId: row.id,
    s3Key: row.s3_key,
    createdAt: row.created_at,
    status: row.processing_status,
  });
}

// 4. Report.
console.log('\n=== Orphan Report ===');
console.log(`Event:                       ${event.name}`);
console.log(`DB rows:                     ${dbRows.length}`);
console.log(`S3 originals matched:        ${dbRows.length - (dbRows.length - s3Keys.size > 0 ? recent + orphans.length + unexpected : 0)}`);
console.log(`Orphans (no S3, deletable):  ${orphans.length}`);
console.log(`Recent (< 1h old, skipped):  ${recent}`);
console.log(`Unexpected (skipped):        ${unexpected}  (status=done/processing or face_count>0)`);

if (orphans.length === 0) {
  console.log('\nNo orphans to delete. Exiting.');
  process.exit(0);
}

// 5. Write the deletion plan.
const outFile = `orphans-${eventId}.json`;
writeFileSync(outFile, JSON.stringify({
  eventId,
  eventName: event.name,
  generatedAt: new Date().toISOString(),
  orphans,
}, null, 2));
console.log(`\nDeletion plan written to ${outFile}`);
console.log('Review the file, then run:');
console.log(`  node scripts/delete-orphans.mjs ${outFile} --apply`);
