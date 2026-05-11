import dotenv from 'dotenv';
// Load .env.local first (developer override), then fall back to .env if any
// values are still missing.
dotenv.config({ path: '.env.local' });
dotenv.config();
import { createClient } from '@supabase/supabase-js';
import { S3Client, CopyObjectCommand } from '@aws-sdk/client-s3';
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
const statusFilter = process.argv[3] || 'pending'; // default: only pending
if (!eventId) {
  console.error('Usage: node scripts/reprocess-photos.mjs <event-id> [status]');
  console.error('  status: pending (default) | failed | all');
  process.exit(1);
}

// Supabase PostgREST caps .select() at 1000 rows per request, so we paginate
// via .range() until we've fetched everything matching the filter.
const PAGE_SIZE = 1000;
const all = [];
for (let from = 0; ; from += PAGE_SIZE) {
  let query = supabase
    .from('photos')
    .select('s3_key')
    .eq('event_id', eventId)
    .order('created_at', { ascending: true })
    .range(from, from + PAGE_SIZE - 1);
  if (statusFilter !== 'all') {
    query = query.eq('processing_status', statusFilter);
  }
  const { data, error } = await query;
  if (error) { console.error(error); process.exit(1); }
  if (!data || data.length === 0) break;
  all.push(...data);
  if (data.length < PAGE_SIZE) break;
}

console.log(`Re-triggering processing for ${all.length} photos (status=${statusFilter}) via S3 self-copy...`);

const reprocessedAt = new Date().toISOString();
const CONCURRENCY = 25;
let sent = 0;
let skipped = 0;
let nextIndex = 0;

async function worker() {
  while (true) {
    const i = nextIndex++;
    if (i >= all.length) return;
    const photo = all[i];
    try {
      // Self-copy with REPLACE metadata triggers s3:ObjectCreated:Copy, which
      // the Lambda picks up through the existing S3 → SQS → Lambda flow. The
      // Lambda only ever trusts real S3 event records (no body.s3Key backdoor).
      await s3.send(new CopyObjectCommand({
        Bucket: S3_BUCKET,
        Key: photo.s3_key,
        CopySource: `${S3_BUCKET}/${encodeURIComponent(photo.s3_key)}`,
        MetadataDirective: 'REPLACE',
        Metadata: { reprocessed_at: reprocessedAt },
      }));
      sent++;
    } catch (err) {
      // Most common: NoSuchKey for orphan rows where the S3 upload never landed.
      // We log and continue rather than halt the whole batch.
      skipped++;
      console.warn(`Skipped ${photo.s3_key}: ${err.name || err.message}`);
    }
    const total = sent + skipped;
    if (total % 200 === 0) {
      console.log(`Progress: ${sent} re-triggered, ${skipped} skipped, ${all.length - total} remaining`);
    }
  }
}

await Promise.all(Array.from({ length: CONCURRENCY }, () => worker()));

console.log(`Done! Re-triggered ${sent}, skipped ${skipped} of ${all.length}. Lambda will pick these up shortly.`);
