import { S3Client, ListObjectsV2Command, DeleteObjectsCommand, HeadObjectCommand } from '@aws-sdk/client-s3';
import { RekognitionClient, DeleteFacesCommand } from '@aws-sdk/client-rekognition';
import { createClient } from '@supabase/supabase-js';
import postgres from 'postgres';

const s3 = new S3Client({ region: process.env.AWS_REGION });
const rekognition = new RekognitionClient({ region: process.env.AWS_REGION });
const supabase = createClient(
  process.env.SUPABASE_URL,
  process.env.SUPABASE_SERVICE_ROLE_KEY
);

// USE_PG_DIRECT routes Lambda DB writes through Supavisor instead of
// supabase-js → PostgREST. See ADR 0008 / FaceIndexer for full rationale.
const USE_PG_DIRECT = process.env.USE_PG_DIRECT === 'true';

let sqlSingleton = null;
function getSql() {
  if (sqlSingleton) return sqlSingleton;
  sqlSingleton = postgres(process.env.SUPABASE_DB_URL, {
    max: 3,
    idle_timeout: 20,
    connect_timeout: 10,
    prepare: false,     // required for Supavisor transaction mode
    ssl: 'require',
  });
  return sqlSingleton;
}

const BUCKET = process.env.S3_BUCKET_NAME;
const COLLECTION_ID = process.env.REKOGNITION_COLLECTION_ID;

// Guardrail: if more than this many events would be deleted in a single run,
// abort. Catches misconfigurations that would otherwise nuke the database.
const MAX_DELETES_PER_RUN = 50;

// Guardrail for the orphan path. A normal hourly run touches at most a few
// hundred rows; anything in 5-figure range is a sign of a bug or backfill.
const MAX_ORPHANS_PER_RUN = 50000;

/**
 * Delete all S3 objects under a given prefix (handles pagination).
 */
async function deleteS3Prefix(prefix) {
  let deleted = 0;
  let continuationToken;

  do {
    const listResult = await s3.send(new ListObjectsV2Command({
      Bucket: BUCKET,
      Prefix: prefix,
      ContinuationToken: continuationToken,
    }));

    const objects = listResult.Contents;
    if (objects && objects.length > 0) {
      await s3.send(new DeleteObjectsCommand({
        Bucket: BUCKET,
        Delete: { Objects: objects.map((o) => ({ Key: o.Key })) },
      }));
      deleted += objects.length;
    }

    continuationToken = listResult.IsTruncated ? listResult.NextContinuationToken : undefined;
  } while (continuationToken);

  return deleted;
}

/**
 * Delete face IDs from Rekognition collection (batches of 4096).
 */
async function deleteRekognitionFaces(faceIds) {
  let deleted = 0;
  for (let i = 0; i < faceIds.length; i += 4096) {
    const batch = faceIds.slice(i, i + 4096);
    await rekognition.send(new DeleteFacesCommand({
      CollectionId: COLLECTION_ID,
      FaceIds: batch,
    }));
    deleted += batch.length;
  }
  return deleted;
}

/**
 * Single Lambda, two scheduled actions, dispatched by `event.action`:
 *   - "events"  (daily)  — original behavior: delete whole events scheduled
 *                           for deletion via events.scheduled_delete_at.
 *   - "orphans" (hourly) — delete photos rows with no S3 backing that are
 *                           older than 24h and never reached the lambda.
 *
 * Defaults to "events" if no action provided (back-compat for any manual
 * invocations that still send {} or omit the field).
 */
export async function handler(event = {}) {
  const action = event?.action || 'events';
  if (action === 'orphans') {
    // Hourly path: two related recoveries that both leave rows in a state
    // the operator/reprocess script can act on.
    //   1. cleanupOrphans()         — delete rows whose S3 object never landed.
    //   2. recoverStuckProcessing() — flip rows whose Lambda died mid-flight
    //                                  (status='processing' forever) back to
    //                                  'pending' so the reprocess script picks
    //                                  them up. See recover-stuck-processing
    //                                  runbook in the vault.
    const orphans = await cleanupOrphans();
    const recovery = await recoverStuckProcessing();
    return { orphans, recovery };
  }
  return await cleanupEvents();
}

async function cleanupEvents() {
  const nowISO = new Date().toISOString();
  console.log(`Cleanup started: deleting events with scheduled_delete_at <= ${nowISO}`);

  // Find events explicitly scheduled for deletion. NULL is excluded so events
  // never auto-delete unless an admin explicitly opted in.
  let expiredEvents;
  if (USE_PG_DIRECT) {
    const sql = getSql();
    expiredEvents = await sql`
      SELECT id, name, scheduled_delete_at FROM events
       WHERE scheduled_delete_at IS NOT NULL
         AND scheduled_delete_at <= ${nowISO}
    `;
  } else {
    const { data, error: fetchError } = await supabase
      .from('events')
      .select('id, name, scheduled_delete_at')
      .lte('scheduled_delete_at', nowISO)
      .not('scheduled_delete_at', 'is', null);
    if (fetchError) {
      console.error('Failed to fetch expired events:', fetchError.message);
      throw fetchError;
    }
    expiredEvents = data;
  }

  if (!expiredEvents || expiredEvents.length === 0) {
    console.log('No events scheduled for deletion. Done.');
    return { cleaned: 0 };
  }

  console.log(`Found ${expiredEvents.length} event(s) scheduled for deletion`);

  // Guardrail: abort runs that would delete an unreasonable number of events.
  if (expiredEvents.length > MAX_DELETES_PER_RUN) {
    const msg = `ABORT: ${expiredEvents.length} events would be deleted, exceeding guardrail of ${MAX_DELETES_PER_RUN}`;
    console.error(msg);
    throw new Error(msg);
  }

  const settled = await Promise.allSettled(
    expiredEvents.map(async (event) => {
      console.log(`Cleaning event "${event.name}" (${event.id})`);

      // 1. Collect face IDs for this event (paginated to avoid PostgREST row limit truncation)
      const faceIds = [];
      const PAGE_SIZE = 1000;
      let offset = 0;
      while (true) {
        let batch;
        if (USE_PG_DIRECT) {
          const sql = getSql();
          batch = await sql`
            SELECT fm.face_id
              FROM face_mappings fm
              JOIN photos p ON p.id = fm.photo_id
             WHERE p.event_id = ${event.id}
             ORDER BY fm.face_id
             LIMIT ${PAGE_SIZE} OFFSET ${offset}
          `;
        } else {
          const { data } = await supabase
            .from('face_mappings')
            .select('face_id, photos!inner(event_id)')
            .eq('photos.event_id', event.id)
            .range(offset, offset + PAGE_SIZE - 1);
          batch = data;
        }
        if (!batch || batch.length === 0) break;
        for (const m of batch) {
          if (m.face_id) faceIds.push(m.face_id);
        }
        if (batch.length < PAGE_SIZE) break;
        offset += PAGE_SIZE;
      }

      // 2. Delete faces from Rekognition + ALL S3 prefixes in parallel
      const [facesDeleted, s3Deleted, thumbsDeleted, displayDeleted, coversDeleted, coversThumbDeleted, coversDisplayDeleted] = await Promise.all([
        faceIds.length > 0 ? deleteRekognitionFaces(faceIds) : Promise.resolve(0),
        deleteS3Prefix(`events/${event.id}/`),
        deleteS3Prefix(`thumbnails/${event.id}/`),
        deleteS3Prefix(`display/${event.id}/`),
        deleteS3Prefix(`covers/${event.id}/`),
        deleteS3Prefix(`covers-thumb/${event.id}/`),
        deleteS3Prefix(`covers-display/${event.id}/`),
      ]);

      // 3. Delete event from DB (cascades to photos + face_mappings)
      if (USE_PG_DIRECT) {
        const sql = getSql();
        await sql`DELETE FROM events WHERE id = ${event.id}`;
      } else {
        const { error: deleteError } = await supabase
          .from('events')
          .delete()
          .eq('id', event.id);
        if (deleteError) throw deleteError;
      }

      const totalS3 = s3Deleted + thumbsDeleted + displayDeleted + coversDeleted + coversThumbDeleted + coversDisplayDeleted;
      console.log(`  Cleaned: ${totalS3} S3 objects, ${facesDeleted} faces`);
      return { eventId: event.id, name: event.name, s3Deleted: totalS3, facesDeleted };
    })
  );

  const results = settled.map((r, i) => {
    if (r.status === 'fulfilled') return r.value;
    console.error(`  Failed to clean event ${expiredEvents[i].id}:`, r.reason?.message);
    return { eventId: expiredEvents[i].id, name: expiredEvents[i].name, error: r.reason?.message };
  });

  const summary = {
    cleaned: results.filter((r) => !r.error).length,
    failed: results.filter((r) => r.error).length,
    results,
  };

  console.log('Cleanup complete:', JSON.stringify(summary));
  return summary;
}

/**
 * Delete photos rows that look like failed uploads:
 *   processing_status = 'pending' AND thumbnail_url IS NULL AND face_count = 0
 *   AND created_at < now() - 24h
 *   AND a HeadObject on the s3_key returns 404
 *
 * The status/thumbnail/face_count combo is "Lambda has never processed this
 * row." 24h is well past the 30-min presigned PUT TTL so we won't race an
 * in-flight upload. The HeadObject is defense-in-depth in case the row was
 * processed but the thumbnail step failed.
 */
async function cleanupOrphans() {
  const cutoff = new Date(Date.now() - 24 * 60 * 60 * 1000).toISOString();
  console.log(`Orphan cleanup started: scanning rows older than ${cutoff}`);

  let candidates;
  if (USE_PG_DIRECT) {
    const sql = getSql();
    candidates = await sql`
      SELECT id, s3_key, event_id FROM photos
       WHERE processing_status = 'pending'
         AND thumbnail_url IS NULL
         AND face_count = 0
         AND created_at < ${cutoff}
    `;
  } else {
    const { data, error: fetchError } = await supabase
      .from('photos')
      .select('id, s3_key, event_id')
      .eq('processing_status', 'pending')
      .is('thumbnail_url', null)
      .eq('face_count', 0)
      .lt('created_at', cutoff);
    if (fetchError) {
      console.error('Failed to fetch orphan candidates:', fetchError.message);
      throw fetchError;
    }
    candidates = data;
  }
  if (!candidates || candidates.length === 0) {
    console.log('No orphan candidates. Done.');
    return { cleaned: 0 };
  }

  console.log(`Verifying ${candidates.length} candidates against S3...`);

  // HeadObject in parallel with bounded concurrency. NoSuchKey -> orphan.
  const HEAD_CONCURRENCY = 25;
  const confirmed = [];
  let cursor = 0;
  async function headWorker() {
    while (cursor < candidates.length) {
      const i = cursor++;
      const row = candidates[i];
      try {
        await s3.send(new HeadObjectCommand({ Bucket: BUCKET, Key: row.s3_key }));
      } catch (err) {
        if (err.name === 'NotFound' || err.name === 'NoSuchKey' || err.$metadata?.httpStatusCode === 404) {
          confirmed.push(row);
        } else {
          console.warn(`  HeadObject error for ${row.s3_key}: ${err.name}`);
        }
      }
    }
  }
  await Promise.all(Array.from({ length: HEAD_CONCURRENCY }, () => headWorker()));

  if (confirmed.length === 0) {
    console.log('All candidates have S3 backing after all. Nothing to delete.');
    return { cleaned: 0 };
  }

  if (confirmed.length > MAX_ORPHANS_PER_RUN) {
    const msg = `ABORT: ${confirmed.length} orphans would be deleted, exceeding guardrail of ${MAX_ORPHANS_PER_RUN}`;
    console.error(msg);
    throw new Error(msg);
  }

  console.log(`Deleting ${confirmed.length} confirmed orphan rows...`);

  // PostgREST .in() URLs overflow the 16KB header limit at ~500 UUIDs;
  // 100 keeps us well under. Direct-PG path inherits the same batch size
  // for consistency, though it has no URL-length concern.
  const DB_BATCH = 100;
  const photoIds = confirmed.map((r) => r.id);
  for (let i = 0; i < photoIds.length; i += DB_BATCH) {
    const batch = photoIds.slice(i, i + DB_BATCH);
    if (USE_PG_DIRECT) {
      const sql = getSql();
      try {
        await sql`DELETE FROM photos WHERE id = ANY(${batch})`;
      } catch (err) {
        console.error(`  DB delete failed at offset ${i}:`, err.message);
        throw err;
      }
    } else {
      const { error } = await supabase.from('photos').delete().in('id', batch);
      if (error) {
        console.error(`  DB delete failed at offset ${i}:`, error.message);
        throw error;
      }
    }
  }

  // Recompute photo_count for each affected event from the live row count.
  const affectedEventIds = [...new Set(confirmed.map((r) => r.event_id))];
  for (const eventId of affectedEventIds) {
    if (USE_PG_DIRECT) {
      const sql = getSql();
      try {
        const [{ count }] = await sql`
          SELECT count(*)::int AS count FROM photos WHERE event_id = ${eventId}
        `;
        await sql`UPDATE events SET photo_count = ${count ?? 0} WHERE id = ${eventId}`;
      } catch (err) {
        console.warn(`  photo_count update failed for ${eventId}: ${err.message}`);
      }
    } else {
      const { count } = await supabase
        .from('photos')
        .select('id', { count: 'exact', head: true })
        .eq('event_id', eventId);
      const { error: updErr } = await supabase
        .from('events')
        .update({ photo_count: count ?? 0 })
        .eq('id', eventId);
      if (updErr) console.warn(`  photo_count update failed for ${eventId}: ${updErr.message}`);
    }
  }

  const summary = {
    cleaned: confirmed.length,
    affectedEvents: affectedEventIds.length,
  };
  console.log('Orphan cleanup complete:', JSON.stringify(summary));
  return summary;
}

/**
 * Reset rows stuck in `processing_status='processing'` back to `'pending'`.
 *
 * Why: the FaceIndexer flips status to 'processing' before doing work, and
 * only flips it again from the catch block (→ 'failed' or 'pending'). If the
 * Lambda is killed by the runtime (timeout, OOM) the catch never runs, so the
 * row sits in 'processing' forever. SQS retries 3× then DLQs the message,
 * meaning no automatic retry will ever recover it.
 *
 * Cutoff: 60 minutes from `created_at`. The schema has no `updated_at`
 * column, but reprocesses don't insert new rows — `created_at` is always the
 * original upload time, so any actively-processing row will have
 * created_at far in the past. With LambdaTimeout=300s and
 * VisibilityTimeout=1800s, a single SQS message can legitimately keep a row
 * in 'processing' for at most VisibilityTimeout × maxReceiveCount = 90min,
 * but in practice the Lambda finishes in seconds. 60min strikes a balance:
 * fast enough for visible recovery within two hourly runs, slow enough to
 * never race a healthy Lambda invocation.
 *
 * Note: we only flip status. We do NOT re-publish an SQS message — the
 * operator runs scripts/reprocess-photos.mjs after seeing the recovery
 * counter move. Keeping the Lambda's blast radius small is intentional.
 */
async function recoverStuckProcessing() {
  const cutoff = new Date(Date.now() - 60 * 60 * 1000).toISOString();
  console.log(`Stuck-processing recovery started: scanning rows older than ${cutoff}`);

  let stuck;
  if (USE_PG_DIRECT) {
    const sql = getSql();
    stuck = await sql`
      SELECT id, event_id FROM photos
       WHERE processing_status = 'processing'
         AND created_at < ${cutoff}
    `;
  } else {
    const { data, error: fetchError } = await supabase
      .from('photos')
      .select('id, event_id')
      .eq('processing_status', 'processing')
      .lt('created_at', cutoff);
    if (fetchError) {
      console.error('Failed to fetch stuck rows:', fetchError.message);
      throw fetchError;
    }
    stuck = data;
  }
  if (!stuck || stuck.length === 0) {
    console.log('No stuck processing rows. Done.');
    return { recovered: 0 };
  }

  // Same spirit as cleanupOrphans guardrail — 5-figure recovery is a bug or
  // a one-off backfill, not steady state. Surface and abort.
  if (stuck.length > MAX_ORPHANS_PER_RUN) {
    const msg = `ABORT: ${stuck.length} stuck rows exceed guardrail of ${MAX_ORPHANS_PER_RUN}`;
    console.error(msg);
    throw new Error(msg);
  }

  console.log(`Resetting ${stuck.length} rows from 'processing' → 'pending'`);

  const DB_BATCH = 100;
  const ids = stuck.map((r) => r.id);
  for (let i = 0; i < ids.length; i += DB_BATCH) {
    const batch = ids.slice(i, i + DB_BATCH);
    // The processing_status = 'processing' clause is a race guard — if a
    // Lambda legitimately finished between our SELECT and this UPDATE we
    // won't clobber the new state ('done' or 'failed').
    if (USE_PG_DIRECT) {
      const sql = getSql();
      try {
        await sql`
          UPDATE photos SET processing_status = 'pending'
           WHERE id = ANY(${batch})
             AND processing_status = 'processing'
        `;
      } catch (err) {
        console.error(`  Reset failed at offset ${i}:`, err.message);
        throw err;
      }
    } else {
      const { error } = await supabase
        .from('photos')
        .update({ processing_status: 'pending' })
        .in('id', batch)
        .eq('processing_status', 'processing');
      if (error) {
        console.error(`  Reset failed at offset ${i}:`, error.message);
        throw error;
      }
    }
  }

  const summary = {
    recovered: stuck.length,
    affectedEvents: new Set(stuck.map((r) => r.event_id)).size,
  };
  console.log('Stuck-processing recovery complete:', JSON.stringify(summary));
  return summary;
}
