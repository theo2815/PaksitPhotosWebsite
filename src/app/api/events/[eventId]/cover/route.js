import { NextResponse } from 'next/server';
import { DeleteObjectCommand, GetObjectCommand, HeadObjectCommand, PutObjectCommand } from '@aws-sdk/client-s3';
import { getSignedUrl } from '@aws-sdk/s3-request-presigner';
import sharp from 'sharp';
import { getS3Client, S3_BUCKET } from '@/lib/aws/s3';
import { getSupabaseServerClient, requireSession } from '@/lib/supabase/server';
import { resolveCoverUrls } from '@/lib/aws/coverUrls';

const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const MAX_COVER_SIZE = 30 * 1024 * 1024; // 30 MB — guard Sharp memory + libvips CVE surface

// POST — get a presigned upload URL for a new cover photo
export async function POST(request, { params }) {
  try {
    const supabase = await getSupabaseServerClient();
    const user = await requireSession(supabase);
    if (!user) {
      return NextResponse.json({ error: { message: 'Unauthorized' } }, { status: 401 });
    }

    const { eventId } = await params;
    if (!UUID_REGEX.test(eventId)) {
      return NextResponse.json({ error: { message: 'Invalid event ID' } }, { status: 400 });
    }
    const { fileName, contentType } = await request.json();

    const ALLOWED_TYPES = ['image/jpeg', 'image/png', 'image/webp'];
    if (!contentType || !ALLOWED_TYPES.includes(contentType)) {
      return NextResponse.json(
        { error: { message: 'Unsupported file type. Allowed: JPEG, PNG, WebP' } },
        { status: 400 }
      );
    }

    const safeName = (fileName || 'cover').replace(/[^a-zA-Z0-9._-]/g, '_');
    const s3Key = `covers/${eventId}/${crypto.randomUUID()}_${safeName}`;

    const s3 = getS3Client();
    const command = new PutObjectCommand({
      Bucket: S3_BUCKET,
      Key: s3Key,
      ContentType: contentType,
    });
    const uploadUrl = await getSignedUrl(s3, command, { expiresIn: 600 });

    return NextResponse.json({ uploadUrl, s3Key });
  } catch (error) {
    console.error('Cover presign error:', error);
    return NextResponse.json(
      { error: { message: 'Failed to generate upload URL' } },
      { status: 500 }
    );
  }
}

// PUT — confirm the cover upload and update the event record
export async function PUT(request, { params }) {
  try {
    const supabase = await getSupabaseServerClient();
    const user = await requireSession(supabase);
    if (!user) {
      return NextResponse.json({ error: { message: 'Unauthorized' } }, { status: 401 });
    }

    const { eventId } = await params;
    if (!UUID_REGEX.test(eventId)) {
      return NextResponse.json({ error: { message: 'Invalid event ID' } }, { status: 400 });
    }
    const { s3Key } = await request.json();

    if (!s3Key) {
      return NextResponse.json(
        { error: { message: 's3Key is required' } },
        { status: 400 }
      );
    }

    // Validate s3Key belongs to this event (covers/ or events/ prefix)
    const validPrefix = s3Key.startsWith(`covers/${eventId}/`) || s3Key.startsWith(`events/${eventId}/`);
    if (!validPrefix || s3Key.includes('..')) {
      return NextResponse.json(
        { error: { message: 'Invalid s3Key for this event' } },
        { status: 400 }
      );
    }

    // Get the old cover key before updating
    const { data: existing } = await supabase
      .from('events')
      .select('cover_photo_s3_key')
      .eq('id', eventId)
      .single();

    const { data, error } = await supabase
      .from('events')
      .update({ cover_photo_s3_key: s3Key })
      .eq('id', eventId)
      .select()
      .single();

    if (error) throw error;

    // Delete old cover from S3 if it was a dedicated cover (not a gallery photo)
    if (existing?.cover_photo_s3_key?.startsWith('covers/')) {
      const oldKey = existing.cover_photo_s3_key;
      const s3Del = getS3Client();
      try {
        await Promise.all([
          s3Del.send(new DeleteObjectCommand({ Bucket: S3_BUCKET, Key: oldKey })),
          s3Del.send(new DeleteObjectCommand({ Bucket: S3_BUCKET, Key: oldKey.replace(/^covers\//, 'covers-thumb/') })),
          s3Del.send(new DeleteObjectCommand({ Bucket: S3_BUCKET, Key: oldKey.replace(/^covers\//, 'covers-display/') })),
        ]);
      } catch { /* best effort cleanup */ }
    }

    const s3 = getS3Client();

    // Generate optimized versions for dedicated cover uploads
    if (s3Key.startsWith('covers/')) {
      try {
        // Size guard: refuse to feed oversized images to Sharp (OOM + libvips CVE surface).
        const head = await s3.send(new HeadObjectCommand({ Bucket: S3_BUCKET, Key: s3Key }));
        if (head.ContentLength && head.ContentLength > MAX_COVER_SIZE) {
          console.warn(`Cover ${s3Key} too large (${head.ContentLength} bytes); skipping optimization`);
          throw new Error('Cover too large for inline optimization');
        }

        const original = await s3.send(new GetObjectCommand({ Bucket: S3_BUCKET, Key: s3Key }));
        const imgBuffer = Buffer.from(await original.Body.transformToByteArray());

        const [thumbBuf, displayBuf] = await Promise.all([
          sharp(imgBuffer).resize({ width: 400, withoutEnlargement: true }).jpeg({ quality: 80 }).toBuffer(),
          sharp(imgBuffer).resize({ width: 1920, withoutEnlargement: true }).jpeg({ quality: 85 }).toBuffer(),
        ]);

        await Promise.all([
          s3.send(new PutObjectCommand({
            Bucket: S3_BUCKET,
            Key: s3Key.replace(/^covers\//, 'covers-thumb/'),
            Body: thumbBuf,
            ContentType: 'image/jpeg',
          })),
          s3.send(new PutObjectCommand({
            Bucket: S3_BUCKET,
            Key: s3Key.replace(/^covers\//, 'covers-display/'),
            Body: displayBuf,
            ContentType: 'image/jpeg',
          })),
        ]);
      } catch (err) {
        console.warn('Cover optimization failed, will serve original:', err.message);
      }
    }

    const urls = await resolveCoverUrls(s3Key);

    return NextResponse.json({ data: { ...data, ...urls } });
  } catch (error) {
    console.error('Cover photo PUT error:', error);
    return NextResponse.json(
      { error: { message: 'Failed to set cover photo' } },
      { status: 500 }
    );
  }
}

export async function DELETE(request, { params }) {
  try {
    const supabase = await getSupabaseServerClient();
    const user = await requireSession(supabase);
    if (!user) {
      return NextResponse.json({ error: { message: 'Unauthorized' } }, { status: 401 });
    }

    const { eventId } = await params;
    if (!UUID_REGEX.test(eventId)) {
      return NextResponse.json({ error: { message: 'Invalid event ID' } }, { status: 400 });
    }

    // Get the current cover key
    const { data: existing } = await supabase
      .from('events')
      .select('cover_photo_s3_key')
      .eq('id', eventId)
      .single();

    const { data, error } = await supabase
      .from('events')
      .update({ cover_photo_s3_key: null })
      .eq('id', eventId)
      .select()
      .single();

    if (error) throw error;

    // Delete the S3 object if it's a dedicated cover upload
    if (existing?.cover_photo_s3_key?.startsWith('covers/')) {
      const s3 = getS3Client();
      const oldKey = existing.cover_photo_s3_key;
      try {
        await Promise.all([
          s3.send(new DeleteObjectCommand({ Bucket: S3_BUCKET, Key: oldKey })),
          s3.send(new DeleteObjectCommand({ Bucket: S3_BUCKET, Key: oldKey.replace(/^covers\//, 'covers-thumb/') })),
          s3.send(new DeleteObjectCommand({ Bucket: S3_BUCKET, Key: oldKey.replace(/^covers\//, 'covers-display/') })),
        ]);
      } catch { /* best effort cleanup */ }
    }

    return NextResponse.json({ data });
  } catch (error) {
    console.error('Cover photo DELETE error:', error);
    return NextResponse.json(
      { error: { message: 'Failed to remove cover photo' } },
      { status: 500 }
    );
  }
}
