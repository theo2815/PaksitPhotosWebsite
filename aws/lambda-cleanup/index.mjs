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
const RETENTION_DAYS = parseInt(process.env.RETENTION_DAYS || '30', 10);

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
  const cutoffDate = new Date();
  cutoffDate.setDate(cutoffDate.getDate() - RETENTION_DAYS);
  const cutoffISO = cutoffDate.toISOString();

  console.log(`Cleanup started: deleting events created before ${cutoffISO} (${RETENTION_DAYS}-day retention)`);

  // Find expired events
  const { data: expiredEvents, error: fetchError } = await supabase
    .from('events')
    .select('id, name, created_at')
    .lt('created_at', cutoffISO);

  if (fetchError) {
    console.error('Failed to fetch expired events:', fetchError.message);
    throw fetchError;
  }

  if (!expiredEvents || expiredEvents.length === 0) {
    console.log('No expired events found. Done.');
    return { cleaned: 0 };
  }

  console.log(`Found ${expiredEvents.length} expired event(s)`);

  const results = [];

  for (const event of expiredEvents) {
    try {
      console.log(`Cleaning event "${event.name}" (${event.id}), created ${event.created_at}`);

      // 1. Collect face IDs for this event
      const { data: faceMappings } = await supabase
        .from('face_mappings')
        .select('face_id, photos!inner(event_id)')
        .eq('photos.event_id', event.id);

      const faceIds = faceMappings?.map((m) => m.face_id).filter(Boolean) || [];

      // 2. Delete faces from Rekognition
      let facesDeleted = 0;
      if (faceIds.length > 0) {
        facesDeleted = await deleteRekognitionFaces(faceIds);
      }

      // 3. Delete S3 objects (originals + thumbnails)
      const s3Deleted = await deleteS3Prefix(`events/${event.id}/`);
      const thumbsDeleted = await deleteS3Prefix(`thumbnails/${event.id}/`);

      // 4. Delete event from DB (cascades to photos + face_mappings)
      const { error: deleteError } = await supabase
        .from('events')
        .delete()
        .eq('id', event.id);

      if (deleteError) throw deleteError;

      console.log(`  Cleaned: ${s3Deleted + thumbsDeleted} S3 objects, ${facesDeleted} faces`);
      results.push({ eventId: event.id, name: event.name, s3Deleted: s3Deleted + thumbsDeleted, facesDeleted });
    } catch (err) {
      console.error(`  Failed to clean event ${event.id}:`, err.message);
      results.push({ eventId: event.id, name: event.name, error: err.message });
    }
  }

  const summary = {
    cleaned: results.filter((r) => !r.error).length,
    failed: results.filter((r) => r.error).length,
    results,
  };

  console.log('Cleanup complete:', JSON.stringify(summary));
  return summary;
}
