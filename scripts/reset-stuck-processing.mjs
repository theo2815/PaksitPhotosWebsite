// One-shot recovery: reset processing -> pending for an event.
// Usage: node scripts/reset-stuck-processing.mjs <event-id>
// Batches the work so each request is small and won't time out at Cloudflare.
import dotenv from 'dotenv';
dotenv.config({ path: '.env.local' });
dotenv.config();
import { createClient } from '@supabase/supabase-js';

const eventId = process.argv[2];
if (!eventId) {
  console.error('Usage: node scripts/reset-stuck-processing.mjs <event-id>');
  process.exit(1);
}

const supabase = createClient(
  process.env.NEXT_PUBLIC_SUPABASE_URL,
  process.env.SUPABASE_SERVICE_ROLE_KEY
);

async function withRetry(fn, label, attempts = 5) {
  for (let i = 1; i <= attempts; i++) {
    try {
      return await fn();
    } catch (e) {
      if (i === attempts) throw e;
      const delay = 1000 * Math.pow(2, i - 1);
      console.warn(`  ${label} attempt ${i} failed (${e?.message?.slice(0, 80) ?? e}); retrying in ${delay}ms`);
      await new Promise((r) => setTimeout(r, delay));
    }
  }
}

console.log(`Fetching IDs in 'processing' state for event ${eventId}...`);
const ids = [];
const PAGE = 500;
for (let from = 0; ; from += PAGE) {
  const { data, error } = await withRetry(
    () => supabase
      .from('photos')
      .select('id')
      .eq('event_id', eventId)
      .eq('processing_status', 'processing')
      .order('id', { ascending: true })
      .range(from, from + PAGE - 1)
      .then((r) => { if (r.error) throw r.error; return r; }),
    `select page from=${from}`,
  );
  if (error) { console.error(error); process.exit(1); }
  if (!data || data.length === 0) break;
  ids.push(...data.map((r) => r.id));
  process.stdout.write(`\r  fetched ${ids.length} ids...`);
  if (data.length < PAGE) break;
}
process.stdout.write('\n');
console.log(`Total to reset: ${ids.length}`);

if (ids.length === 0) {
  console.log('Nothing to do.');
  process.exit(0);
}

const BATCH = 100;
let updated = 0;
for (let i = 0; i < ids.length; i += BATCH) {
  const slice = ids.slice(i, i + BATCH);
  await withRetry(
    () => supabase
      .from('photos')
      .update({ processing_status: 'pending' })
      .in('id', slice)
      .eq('processing_status', 'processing')
      .then((r) => { if (r.error) throw r.error; return r; }),
    `update batch i=${i}`,
  );
  updated += slice.length;
  process.stdout.write(`\r  updated ${updated}/${ids.length}`);
}
process.stdout.write('\n');
console.log(`Done. Reset ~${updated} rows from 'processing' -> 'pending' (race-guarded).`);
