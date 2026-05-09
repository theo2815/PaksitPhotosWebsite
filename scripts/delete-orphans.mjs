import dotenv from 'dotenv';
dotenv.config({ path: '.env.local' });
dotenv.config();

import { createClient } from '@supabase/supabase-js';
import { readFileSync } from 'node:fs';
import assert from 'node:assert';

assert(process.env.NEXT_PUBLIC_SUPABASE_URL, 'NEXT_PUBLIC_SUPABASE_URL must be set');
assert(process.env.SUPABASE_SERVICE_ROLE_KEY, 'SUPABASE_SERVICE_ROLE_KEY must be set');

const supabase = createClient(
  process.env.NEXT_PUBLIC_SUPABASE_URL,
  process.env.SUPABASE_SERVICE_ROLE_KEY
);

const inputFile = process.argv[2];
const apply = process.argv.includes('--apply');
if (!inputFile) {
  console.error('Usage: node scripts/delete-orphans.mjs <orphans.json> [--apply]');
  process.exit(1);
}

const plan = JSON.parse(readFileSync(inputFile, 'utf8'));
const { eventId, eventName, orphans } = plan;

console.log(`Event:               ${eventName} (${eventId})`);
console.log(`Orphan rows to del:  ${orphans.length}`);

if (!apply) {
  console.log('\n--apply NOT set. Exiting without changes.');
  console.log('Re-run with --apply to proceed.');
  process.exit(0);
}

console.log('\n*** APPLYING DELETIONS ***\n');

// Orphans never reached the FaceIndexer Lambda (no S3 object means no
// ObjectCreated event), so face_mappings should be empty for them and there
// is nothing to clean up in Rekognition or S3.
//
// Batch is 100: PostgREST .in() goes in the URL and overflows the 16KB
// header limit at ~500 UUIDs.
const photoIds = orphans.map((o) => o.photoId);
const DB_BATCH = 100;
let dbDeleted = 0;
console.log(`Deleting ${orphans.length} orphan photo rows...`);
for (let i = 0; i < photoIds.length; i += DB_BATCH) {
  const batch = photoIds.slice(i, i + DB_BATCH);
  const { error } = await supabase.from('photos').delete().in('id', batch);
  if (error) {
    console.error(`  DB delete failed at offset ${i}:`, error.message);
    process.exit(1);
  }
  dbDeleted += batch.length;
  if (dbDeleted % 1000 === 0 || dbDeleted === photoIds.length) {
    console.log(`  ${dbDeleted}/${photoIds.length} deleted`);
  }
}

// Recompute photo_count from the actual row count.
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
console.log(`Deleted: ${dbDeleted} orphan photo rows`);
