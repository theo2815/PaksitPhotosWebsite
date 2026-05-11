// Quick health probe — fires N small SELECTs at Supabase, reports timing.
import dotenv from 'dotenv';
dotenv.config({ path: '.env.local' });
import { createClient } from '@supabase/supabase-js';

const supabase = createClient(
  process.env.NEXT_PUBLIC_SUPABASE_URL,
  process.env.SUPABASE_SERVICE_ROLE_KEY
);

const N = 5;
for (let i = 0; i < N; i++) {
  const t0 = Date.now();
  const { data, error } = await supabase
    .from('photos')
    .select('id', { count: 'exact', head: true })
    .eq('event_id', '12d04a4d-585c-43e1-bf75-8b32051f508a')
    .eq('processing_status', 'done');
  const dt = Date.now() - t0;
  if (error) {
    console.log(`probe ${i + 1}: ERROR after ${dt}ms — ${(error.message || JSON.stringify(error)).slice(0, 100)}`);
  } else {
    console.log(`probe ${i + 1}: OK ${dt}ms (done count = ${data?.length ?? '?'})`);
  }
  await new Promise((r) => setTimeout(r, 500));
}
