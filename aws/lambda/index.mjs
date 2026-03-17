import { RekognitionClient, IndexFacesCommand } from '@aws-sdk/client-rekognition';
import { S3Client, GetObjectCommand, PutObjectCommand } from '@aws-sdk/client-s3';
import { createClient } from '@supabase/supabase-js';
import sharp from 'sharp';

const rekognition = new RekognitionClient({ region: process.env.AWS_REGION });
const s3 = new S3Client({ region: process.env.AWS_REGION });
const supabase = createClient(
  process.env.SUPABASE_URL,
  process.env.SUPABASE_SERVICE_ROLE_KEY
);

const COLLECTION_ID = process.env.REKOGNITION_COLLECTION_ID;
const BUCKET = process.env.S3_BUCKET_NAME;
const THUMB_MAX_WIDTH = 400;
const THUMB_QUALITY = 80;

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
    MaxFaces: 50,
    QualityFilter: 'AUTO',
  });

  const result = await rekognition.send(command);
  return result.FaceRecords || [];
}

async function generateThumbnail(s3Key) {
  // Download original from S3
  const getCmd = new GetObjectCommand({ Bucket: BUCKET, Key: s3Key });
  const { Body, ContentType } = await s3.send(getCmd);
  const chunks = [];
  for await (const chunk of Body) chunks.push(chunk);
  const buffer = Buffer.concat(chunks);

  const image = sharp(buffer);
  const metadata = await image.metadata();

  // Extract EXIF date_taken (DateTimeOriginal or CreateDate)
  let dateTaken = null;
  const exifDate = metadata.exif ? parseExifDate(metadata.exif) : null;
  if (exifDate) {
    dateTaken = exifDate;
  }

  // Auto-rotate from EXIF orientation, then resize
  const thumbBuffer = await image
    .rotate()
    .resize({ width: THUMB_MAX_WIDTH, withoutEnlargement: true })
    .jpeg({ quality: THUMB_QUALITY })
    .toBuffer();

  // Upload thumbnail to S3 under thumbnails/ prefix
  const thumbKey = s3Key.replace(/^events\//, 'thumbnails/');
  const putCmd = new PutObjectCommand({
    Bucket: BUCKET,
    Key: thumbKey,
    Body: thumbBuffer,
    ContentType: 'image/jpeg',
    CacheControl: 'public, max-age=31536000, immutable',
  });
  await s3.send(putCmd);

  return { thumbKey, dateTaken };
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
  const { data: photo, error: findError } = await supabase
    .from('photos')
    .select('id, processing_status')
    .eq('s3_key', s3Key)
    .maybeSingle();

  if (findError) throw new Error(`DB lookup failed for ${s3Key}: ${findError.message}`);

  if (!photo) {
    // Row not yet committed — throw so SQS retries (up to 3 attempts before DLQ)
    throw new Error(`No photo row found for s3_key=${s3Key}, will retry`);
  }

  if (photo.processing_status === 'done') {
    console.log(`Photo ${photo.id} already processed, skipping`);
    return;
  }

  await supabase
    .from('photos')
    .update({ processing_status: 'processing' })
    .eq('id', photo.id);

  try {
    // Run face indexing and thumbnail generation in parallel
    const [faceRecords, { thumbKey, dateTaken }] = await Promise.all([
      indexFaces(s3Key),
      generateThumbnail(s3Key),
    ]);

    if (faceRecords.length > 0) {
      const mappings = faceRecords.map((record) => ({
        photo_id: photo.id,
        face_id: record.Face.FaceId,
        confidence: record.Face.Confidence,
        bbox: record.Face.BoundingBox,
      }));

      const { error: mappingError } = await supabase
        .from('face_mappings')
        .insert(mappings);

      if (mappingError) {
        console.error(`face_mappings insert failed for photo ${photo.id}:`, mappingError.message);
      }
    }

    const updateData = {
      processing_status: 'done',
      face_count: faceRecords.length,
      thumbnail_url: thumbKey,
    };
    if (dateTaken) {
      updateData.date_taken = dateTaken;
    }

    await supabase
      .from('photos')
      .update(updateData)
      .eq('id', photo.id);

    console.log(`Indexed photo ${photo.id}: ${faceRecords.length} face(s), thumb=${thumbKey}, dateTaken=${dateTaken || 'none'}`);
  } catch (err) {
    console.error(`Processing failed for ${s3Key}:`, err.message);

    // Rekognition throttling — don't mark as failed, let SQS retry
    const isThrottle = err.name === 'ProvisionedThroughputExceededException'
      || err.message?.includes('Provisioned rate exceeded')
      || err.name === 'ThrottlingException';

    if (!isThrottle) {
      await supabase
        .from('photos')
        .update({ processing_status: 'failed' })
        .eq('id', photo.id);
    } else {
      // Reset to pending so it can be retried
      await supabase
        .from('photos')
        .update({ processing_status: 'pending' })
        .eq('id', photo.id);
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

    if (body.s3Key) {
      return body.s3Key;
    }

    throw new Error('Unrecognized message format');
  } catch (err) {
    console.error('Failed to parse SQS record:', err.message, 'body:', record.body);
    throw err;
  }
}

export async function handler(event) {
  const batchItemFailures = [];

  // Process all records in parallel for throughput
  const results = await Promise.allSettled(
    event.Records.map(async (record) => {
      const s3Key = extractS3Key(record);

      if (!s3Key.startsWith('events/')) {
        console.log(`Skipping non-event object: ${s3Key}`);
        return;
      }

      await processPhoto(s3Key);
    })
  );

  // Collect failures for SQS retry
  results.forEach((result, index) => {
    if (result.status === 'rejected') {
      const record = event.Records[index];
      console.error(`Failed to process record ${record.messageId}:`, result.reason?.message);
      batchItemFailures.push({ itemIdentifier: record.messageId });
    }
  });

  return { batchItemFailures };
}
