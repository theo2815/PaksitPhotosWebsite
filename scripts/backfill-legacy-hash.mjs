// One-shot recovery: backfill `file_hash` for legacy rows whose hash is NULL.
// Why: migration 015 added `CHECK (file_hash IS NOT NULL) NOT VALID`. The
// `NOT VALID` skips the existing-row scan, but Postgres still validates the
// post-update row on every UPDATE — so any update touching a NULL-hash row
// silently fails. That includes the FaceIndexer Lambda's status flips, which
// is why so many legacy photos are stuck in 'pending'/'processing'.
// Setting file_hash to `legacy-<uuid>` is unique-index-safe and unblocks all
// future updates.
//
// Usage: node scripts/backfill-legacy-hash.mjs <event-id>
import dotenv from 'dotenv';
dotenv.config({ path: '.env.local' });
dotenv.config();
import { createClient } from '@supabase/supabase-js';

const eventId = process.argv[2];
if (!eventId) {
  console.error('Usage: node scripts/backfill-legacy-hash.mjs <event-id>');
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
      const msg = (e?.message ?? String(e)).slice(0, 80);
      console.warn(`  ${label} attempt ${i} failed (${msg}); retrying in ${delay}ms`);
      await new Promise((r) => setTimeout(r, delay));
    }
  }
}

console.log(`Fetching IDs with NULL file_hash for event ${eventId}...`);
const ids = [];
const PAGE = 500;
// Order by id keeps the cursor stable and lets us paginate without skipping rows.
let lastId = '00000000-0000-0000-0000-000000000000';
while (true) {
  const { data } = await withRetry(
    () => supabase
      .from('photos')
      .select('id')
      .eq('event_id', eventId)
      .is('file_hash', null)
      .gt('id', lastId)
      .order('id', { ascending: true })
      .limit(PAGE)
      .then((r) => { if (r.error) throw r.error; return r; }),
    `select after ${lastId.slice(0, 8)}`,
  );
  if (!data || data.length === 0) break;
  for (const row of data) ids.push(row.id);
  lastId = data[data.length - 1].id;
  process.stdout.write(`\r  fetched ${ids.length} ids...`);
  if (data.length < PAGE) break;
}
process.stdout.write('\n');
console.log(`Total to backfill: ${ids.length}`);

if (ids.length === 0) {
  console.log('Nothing to do — no null-hash rows.');
  process.exit(0);
}

// Each row gets a unique placeholder hash. The partial UNIQUE index
// idx_photos_event_hash WHERE file_hash IS NOT NULL means uniqueness only
// applies once we set a value — `legacy-<uuid>` is unique by construction.
const BATCH = 50; // smaller batches: each UPDATE is per-id, so PostgREST
// makes BATCH separate calls under the hood. Keep gentle on the DB while
// the queue is in flight.
let updated = 0;
for (let i = 0; i < ids.length; i += BATCH) {
  const slice = ids.slice(i, i + BATCH);
  await withRetry(
    async () => {
      // PostgREST can't compute `legacy-` || id in a single UPDATE, so we
      // do per-id UPDATEs in parallel inside this batch. .is('file_hash', null)
      // makes each call idempotent.
      const results = await Promise.all(
        slice.map((id) =>
          supabase
            .from('photos')
            .update({ file_hash: `legacy-${id}` })
            .eq('id', id)
            .is('file_hash', null)
        )
      );
      const errs = results.filter((r) => r.error);
      if (errs.length > 0) throw errs[0].error;
    },
    `batch i=${i}`,
  );
  updated += slice.length;
  process.stdout.write(`\r  backfilled ${updated}/${ids.length}`);
}
process.stdout.write('\n');
console.log(`Done. Backfilled ${updated} rows with legacy-<uuid> placeholders.`);
