import 'dotenv/config';
import { createClient } from '@supabase/supabase-js';
import { execFileSync } from 'child_process';

const supabase = createClient(
  process.env.NEXT_PUBLIC_SUPABASE_URL,
  process.env.SUPABASE_SERVICE_ROLE_KEY
);
const QUEUE_URL = process.env.AWS_SQS_QUEUE_URL;
const S3_BUCKET = process.env.AWS_S3_BUCKET_NAME;

const eventId = process.argv[2] || '8c3a716d-5169-4528-96c4-08c8c36b3777';

const { data, error } = await supabase
  .from('photos')
  .select('s3_key')
  .eq('event_id', eventId);

if (error) { console.error(error); process.exit(1); }
console.log(`Sending ${data.length} photos to SQS for reprocessing...`);

let sent = 0;
for (const photo of data) {
  const body = JSON.stringify({
    Records: [{ s3: { bucket: { name: S3_BUCKET }, object: { key: photo.s3_key } } }]
  });

  execFileSync('aws', [
    'sqs', 'send-message',
    '--queue-url', QUEUE_URL,
    '--region', 'ap-southeast-1',
    '--message-body', body,
  ], { stdio: 'pipe' });

  sent++;
  if (sent % 10 === 0) console.log(`Sent ${sent}/${data.length}`);
}

console.log(`Done! Sent ${sent} messages. Lambda will pick these up shortly.`);
