import { S3Client, ListObjectsV2Command, DeleteObjectsCommand } from '@aws-sdk/client-s3';
import { RekognitionClient, DeleteFacesCommand } from '@aws-sdk/client-rekognition';
import { createClient } from '@supabase/supabase-js';

const s3 = new S3Client({ region: process.env.AWS_REGION });
const rekognition = new RekognitionClient({ region: process.env.AWS_REGION });
const supabase = createClient(
  process.env.SUPABASE_URL,
  process.env.SUPABASE_SERVICE_ROLE_KEY
);

const BUCKET = process.env.S3_BUCKET_NAME;
const COLLECTION_ID = process.env.REKOGNITION_COLLECTION_ID;

// Guardrail: if more than this many events would be deleted in a single run,
// abort. Catches misconfigurations that would otherwise nuke the database.
const MAX_DELETES_PER_RUN = 50;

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

export async function handler() {
  const nowISO = new Date().toISOString();
  console.log(`Cleanup started: deleting events with scheduled_delete_at <= ${nowISO}`);

  // Find events explicitly scheduled for deletion. NULL is excluded so events
  // never auto-delete unless an admin explicitly opted in.
  const { data: expiredEvents, error: fetchError } = await supabase
    .from('events')
    .select('id, name, scheduled_delete_at')
    .lte('scheduled_delete_at', nowISO)
    .not('scheduled_delete_at', 'is', null);

  if (fetchError) {
    console.error('Failed to fetch expired events:', fetchError.message);
    throw fetchError;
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
        const { data: batch } = await supabase
          .from('face_mappings')
          .select('face_id, photos!inner(event_id)')
          .eq('photos.event_id', event.id)
          .range(offset, offset + PAGE_SIZE - 1);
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
      const { error: deleteError } = await supabase
        .from('events')
        .delete()
        .eq('id', event.id);

      if (deleteError) throw deleteError;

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
