import 'dotenv/config';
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
if (!eventId) {
  console.error('Usage: node scripts/reprocess-photos.mjs <event-id>');
  process.exit(1);
}

const { data, error } = await supabase
  .from('photos')
  .select('s3_key')
  .eq('event_id', eventId);

if (error) { console.error(error); process.exit(1); }
console.log(`Re-triggering processing for ${data.length} photos via S3 self-copy...`);

const reprocessedAt = new Date().toISOString();
let sent = 0;
for (const photo of data) {
  // Self-copy with REPLACE metadata triggers s3:ObjectCreated:Copy, which the
  // Lambda picks up through the existing S3 → SQS → Lambda flow. The Lambda
  // only ever trusts real S3 event records (no body.s3Key backdoor).
  await s3.send(new CopyObjectCommand({
    Bucket: S3_BUCKET,
    Key: photo.s3_key,
    CopySource: `${S3_BUCKET}/${encodeURIComponent(photo.s3_key)}`,
    MetadataDirective: 'REPLACE',
    Metadata: { reprocessed_at: reprocessedAt },
  }));

  sent++;
  if (sent % 10 === 0) console.log(`Re-triggered ${sent}/${data.length}`);
}

console.log(`Done! Re-triggered ${sent} photos. Lambda will pick these up shortly.`);
