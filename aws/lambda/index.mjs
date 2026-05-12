import { RekognitionClient, IndexFacesCommand } from '@aws-sdk/client-rekognition';
import { S3Client, GetObjectCommand, PutObjectCommand } from '@aws-sdk/client-s3';
import { createClient } from '@supabase/supabase-js';
import postgres from 'postgres';
import sharp from 'sharp';

const rekognition = new RekognitionClient({ region: process.env.AWS_REGION });
const s3 = new S3Client({ region: process.env.AWS_REGION });
const supabase = createClient(
  process.env.SUPABASE_URL,
  process.env.SUPABASE_SERVICE_ROLE_KEY
);

// USE_PG_DIRECT routes Lambda DB writes through Supavisor (transaction-mode
// pooler) instead of supabase-js → PostgREST. Isolating Lambda writes onto a
// separate backend pool prevents user-facing API routes from contending with
// the ingest workload during 10k–20k-photo uploads. See ADR 0008.
const USE_PG_DIRECT = process.env.USE_PG_DIRECT === 'true';

let sqlSingleton = null;
function getSql() {
  if (sqlSingleton) return sqlSingleton;
  sqlSingleton = postgres(process.env.SUPABASE_DB_URL, {
    max: 3,             // ~30 backend conns at peak (10 warm Lambdas × 3)
    idle_timeout: 20,
    connect_timeout: 10,
    prepare: false,     // required for Supavisor transaction mode
    ssl: 'require',
  });
  return sqlSingleton;
}

const COLLECTION_ID = process.env.REKOGNITION_COLLECTION_ID;
const BUCKET = process.env.S3_BUCKET_NAME;
const THUMB_MAX_WIDTH = 400;
const THUMB_QUALITY = 80;
const DISPLAY_MAX_WIDTH = 1920;
const DISPLAY_QUALITY = 85;

async function indexFaces(s3Key) {
  const command = new IndexFacesCommand({
    CollectionId: COLLECTION_ID,
    Image: {
      S3Object: {
        Bucket: BUCKET,
        Name: s3Key,
      },
    },
    ExternalImageId: s3Key.replace(/[^a-zA-Z0-9_.\-:]/g, '_'),
    DetectionAttributes: ['DEFAULT'],
    MaxFaces: 100,
    QualityFilter: 'AUTO',
  });

  const result = await rekognition.send(command);
  return result.FaceRecords || [];
}

async function generateThumbnail(s3Key) {
  // Download original from S3
  const getCmd = new GetObjectCommand({ Bucket: BUCKET, Key: s3Key });
  const { Body } = await s3.send(getCmd);
  const chunks = [];
  for await (const chunk of Body) chunks.push(chunk);
  const buffer = Buffer.concat(chunks);

  // Create a single Sharp pipeline, clone it for each output to avoid
  // loading the buffer twice into memory.
  const pipeline = sharp(buffer);
  const metadata = await pipeline.metadata();

  // Extract EXIF date_taken
  let dateTaken = null;
  const exifDate = metadata.exif ? parseExifDate(metadata.exif) : null;
  if (exifDate) dateTaken = exifDate;

  // Auto-rotate from EXIF orientation, then generate both sizes in one pass
  const rotated = pipeline.rotate();
  const [thumbBuffer, displayBuffer] = await Promise.all([
    rotated.clone()
      .resize({ width: THUMB_MAX_WIDTH, withoutEnlargement: true })
      .jpeg({ quality: THUMB_QUALITY })
      .toBuffer(),
    rotated.clone()
      .resize({ width: DISPLAY_MAX_WIDTH, withoutEnlargement: true })
      .jpeg({ quality: DISPLAY_QUALITY })
      .toBuffer(),
  ]);

  const thumbKey = s3Key.replace(/^events\//, 'thumbnails/');
  const displayKey = s3Key.replace(/^events\//, 'display/');

  // Upload both derived images in parallel
  await Promise.all([
    s3.send(new PutObjectCommand({
      Bucket: BUCKET,
      Key: thumbKey,
      Body: thumbBuffer,
      ContentType: 'image/jpeg',
      CacheControl: 'public, max-age=31536000, immutable',
    })),
    s3.send(new PutObjectCommand({
      Bucket: BUCKET,
      Key: displayKey,
      Body: displayBuffer,
      ContentType: 'image/jpeg',
      CacheControl: 'public, max-age=31536000, immutable',
    })),
  ]);

  return { thumbKey, displayKey, dateTaken };
}

/**
 * Parse EXIF DateTimeOriginal from raw EXIF buffer.
 * Searches for tag 0x9003 (DateTimeOriginal) first, then falls back to
 * tag 0x9004 (DateTimeDigitized), then any EXIF date pattern.
 * EXIF date format: "YYYY:MM:DD HH:MM:SS"
 */
function parseExifDate(exifBuffer) {
  try {
    const buf = Buffer.isBuffer(exifBuffer) ? exifBuffer : Buffer.from(exifBuffer);
    const datePattern = /(\d{4}):(\d{2}):(\d{2}) (\d{2}):(\d{2}):(\d{2})/;

    // Try to find DateTimeOriginal (tag 0x9003) or DateTimeDigitized (0x9004)
    // by locating the tag bytes and reading the 19-byte string after the value offset
    for (const tag of [0x9003, 0x9004]) {
      const tagHi = (tag >> 8) & 0xff;
      const tagLo = tag & 0xff;
      // EXIF can be big-endian (MM) or little-endian (II)
      for (let i = 0; i < buf.length - 20; i++) {
        if ((buf[i] === tagHi && buf[i + 1] === tagLo) ||
            (buf[i] === tagLo && buf[i + 1] === tagHi)) {
          // Scan ahead within a reasonable range for a date string
          const searchStart = Math.max(0, i - 4);
          const searchEnd = Math.min(buf.length, i + 100);
          const slice = buf.subarray(searchStart, searchEnd).toString('latin1');
          const match = slice.match(datePattern);
          if (match) {
            const [, year, month, day, hour, min, sec] = match;
            const isoStr = `${year}-${month}-${day}T${hour}:${min}:${sec}`;
            const date = new Date(isoStr);
            if (!isNaN(date.getTime()) && date.getFullYear() >= 1970 && date.getFullYear() <= 2100) {
              return date.toISOString();
            }
          }
        }
      }
    }

    // Fallback: find any date pattern (may be DateTime/modification date)
    const fullStr = buf.toString('latin1');
    const match = fullStr.match(datePattern);
    if (match) {
      const [, year, month, day, hour, min, sec] = match;
      const isoStr = `${year}-${month}-${day}T${hour}:${min}:${sec}`;
      const date = new Date(isoStr);
      if (!isNaN(date.getTime()) && date.getFullYear() >= 1970 && date.getFullYear() <= 2100) {
        return date.toISOString();
      }
    }
  } catch (e) {
    console.warn('Failed to parse EXIF date:', e.message);
  }
  return null;
}

async function processPhoto(s3Key) {
  let photo;
  if (USE_PG_DIRECT) {
    const sql = getSql();
    const rows = await sql`
      SELECT id, processing_status FROM photos WHERE s3_key = ${s3Key}
    `;
    photo = rows[0] || null;
  } else {
    const { data, error: findError } = await supabase
      .from('photos')
      .select('id, processing_status')
      .eq('s3_key', s3Key)
      .maybeSingle();
    if (findError) throw new Error(`DB lookup failed for ${s3Key}: ${findError.message}`);
    photo = data;
  }

  if (!photo) {
    // Row not yet committed — throw so SQS retries (up to 3 attempts before DLQ)
    throw new Error(`No photo row found for s3_key=${s3Key}, will retry`);
  }

  if (photo.processing_status === 'done') {
    console.log(`Photo ${photo.id} already processed, skipping`);
    return;
  }

  // All UPDATEs below are checked. Silently-dropped errors from a forgotten
  // return-value check are what hid the migration-015 constraint incident
  // on 2026-05-11 — photos sat in 'pending' or 'processing' for weeks
  // with no log line, no DLQ message, no metric. Throw on every error so
  // failures surface via batchItemFailures → SQS retry → DLQ alarm.
  if (USE_PG_DIRECT) {
    const sql = getSql();
    await sql`UPDATE photos SET processing_status = 'processing' WHERE id = ${photo.id}`;
  } else {
    const { error } = await supabase
      .from('photos')
      .update({ processing_status: 'processing' })
      .eq('id', photo.id);
    if (error) throw new Error(`Set processing failed for photo ${photo.id}: ${error.message}`);
  }

  try {
    // Step 1: Generate thumbnail + display images.
    // If this fails, face indexing is not attempted — avoids orphaned Rekognition faces.
    const { thumbKey, displayKey, dateTaken } = await generateThumbnail(s3Key);

    // Step 1b: Immediately push thumbnail/display URLs to DB so the photo is
    // visible in the gallery via the Supabase realtime subscription. Face
    // indexing (Step 2) can take 1-3 more seconds — no reason to block visibility.
    const earlyUpdate = { thumbnail_url: thumbKey, display_url: displayKey };
    if (dateTaken) earlyUpdate.date_taken = dateTaken;
    if (USE_PG_DIRECT) {
      const sql = getSql();
      if (dateTaken) {
        await sql`
          UPDATE photos
             SET thumbnail_url = ${thumbKey},
                 display_url = ${displayKey},
                 date_taken = ${dateTaken}
           WHERE id = ${photo.id}
        `;
      } else {
        await sql`
          UPDATE photos
             SET thumbnail_url = ${thumbKey},
                 display_url = ${displayKey}
           WHERE id = ${photo.id}
        `;
      }
    } else {
      const { error } = await supabase.from('photos').update(earlyUpdate).eq('id', photo.id);
      if (error) throw new Error(`Early thumbnail update failed for photo ${photo.id}: ${error.message}`);
    }

    // Step 2: Index faces in Rekognition (slower, but photo is already visible).
    const faceRecords = await indexFaces(s3Key);

    // Step 3: Insert face mappings. Uses upsert with onConflict so retries are safe
    // (relies on the UNIQUE(photo_id, face_id) constraint added in migration 008).
    if (faceRecords.length > 0) {
      const mappings = faceRecords.map((record) => ({
        photo_id: photo.id,
        face_id: record.Face.FaceId,
        confidence: record.Face.Confidence,
        bbox: record.Face.BoundingBox,
      }));

      if (USE_PG_DIRECT) {
        const sql = getSql();
        await sql`
          INSERT INTO face_mappings ${sql(mappings, 'photo_id', 'face_id', 'confidence', 'bbox')}
          ON CONFLICT (photo_id, face_id) DO NOTHING
        `;
      } else {
        const { error: mappingError } = await supabase
          .from('face_mappings')
          .upsert(mappings, { onConflict: 'photo_id,face_id', ignoreDuplicates: true });

        if (mappingError) {
          // Throw so SQS retries — photo stays in 'processing' and retry is safe
          // (thumbnails already in S3, Rekognition indexing is idempotent, upsert is idempotent)
          throw new Error(`face_mappings upsert failed for photo ${photo.id}: ${mappingError.message}`);
        }
      }
    }

    // Step 4: Final update — mark processing complete with face count.
    if (USE_PG_DIRECT) {
      const sql = getSql();
      await sql`
        UPDATE photos
           SET processing_status = 'done',
               face_count = ${faceRecords.length}
         WHERE id = ${photo.id}
      `;
    } else {
      const { error } = await supabase
        .from('photos')
        .update({
          processing_status: 'done',
          face_count: faceRecords.length,
        })
        .eq('id', photo.id);
      if (error) throw new Error(`Final done update failed for photo ${photo.id}: ${error.message}`);
    }

    console.log(`Indexed photo ${photo.id}: ${faceRecords.length} face(s), thumb=${thumbKey}, dateTaken=${dateTaken || 'none'}`);
  } catch (err) {
    console.error(`Processing failed for ${s3Key}:`, err.message);

    // Rekognition throttling — don't mark as failed, let SQS retry
    const isThrottle = err.name === 'ProvisionedThroughputExceededException'
      || err.message?.includes('Provisioned rate exceeded')
      || err.name === 'ThrottlingException';

    // The status flip inside catch is best-effort: if it fails too (e.g.,
    // Supabase is the reason we're in this catch), we log but don't mask
    // the original err — re-throwing that is what triggers SQS retry.
    const nextStatus = isThrottle ? 'pending' : 'failed';
    if (USE_PG_DIRECT) {
      try {
        const sql = getSql();
        await sql`UPDATE photos SET processing_status = ${nextStatus} WHERE id = ${photo.id}`;
      } catch (flipErr) {
        console.error(`  Failed to set status=${nextStatus} for photo ${photo.id}: ${flipErr.message}`);
      }
    } else {
      const { error: flipError } = await supabase
        .from('photos')
        .update({ processing_status: nextStatus })
        .eq('id', photo.id);
      if (flipError) {
        console.error(`  Failed to set status=${nextStatus} for photo ${photo.id}: ${flipError.message}`);
      }
    }

    throw err;
  }
}

function extractS3Key(record) {
  try {
    const body = JSON.parse(record.body);

    if (body.Records?.[0]?.s3) {
      const s3Record = body.Records[0].s3;
      return decodeURIComponent(s3Record.object.key.replace(/\+/g, ' '));
    }

    // Reprocessing must go through real S3 events. Trigger via S3 CopyObject
    // (zero-byte self-copy) so this Lambda only ever trusts the bucket as the
    // source of truth for which keys exist.
    throw new Error('Unrecognized message format');
  } catch (err) {
    console.error('Failed to parse SQS record:', err.message, 'body:', record.body);
    throw err;
  }
}

// Max photos processed simultaneously within a single Lambda invocation.
// Limits peak memory (each photo loads full image + Sharp buffers) and
// prevents exceeding Rekognition TPS quota from a single Lambda.
// Reduced from 5 to 3 to prevent OOM with large DSLR images (20-50MB each).
// At 1536MB Lambda memory: 3 concurrent × ~200MB Sharp working memory = safe headroom.
const PROCESS_CONCURRENCY = 3;

export async function handler(event) {
  const batchItemFailures = [];
  const results = new Array(event.Records.length);
  let cursor = 0;

  async function worker() {
    while (cursor < event.Records.length) {
      const i = cursor++;
      const record = event.Records[i];
      try {
        const s3Key = extractS3Key(record);
        if (!s3Key.startsWith('events/')) {
          console.log(`Skipping non-event object: ${s3Key}`);
          results[i] = { status: 'fulfilled' };
          continue;
        }
        await processPhoto(s3Key);
        results[i] = { status: 'fulfilled' };
      } catch (error) {
        results[i] = { status: 'rejected', reason: error };
      }
    }
  }

  // Run workers with controlled concurrency instead of all 15 at once
  await Promise.all(
    Array.from(
      { length: Math.min(PROCESS_CONCURRENCY, event.Records.length) },
      () => worker()
    )
  );

  // Collect failures for SQS retry
  results.forEach((result, index) => {
    if (result?.status === 'rejected') {
      const record = event.Records[index];
      console.error(`Failed to process record ${record.messageId}:`, result.reason?.message);
      batchItemFailures.push({ itemIdentifier: record.messageId });
    }
  });

  return { batchItemFailures };
}
