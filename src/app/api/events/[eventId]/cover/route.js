import { NextResponse } from 'next/server';
import { DeleteObjectCommand, GetObjectCommand, PutObjectCommand } from '@aws-sdk/client-s3';
import { getSignedUrl } from '@aws-sdk/s3-request-presigner';
import { getS3Client, S3_BUCKET } from '@/lib/aws/s3';
import { getSupabaseServerClient, requireAuth } from '@/lib/supabase/server';

// POST — get a presigned upload URL for a new cover photo
export async function POST(request, { params }) {
  try {
    const supabase = await getSupabaseServerClient();
    const user = await requireAuth(supabase);
    if (!user) {
      return NextResponse.json({ error: { message: 'Unauthorized' } }, { status: 401 });
    }

    const { eventId } = await params;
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
    const user = await requireAuth(supabase);
    if (!user) {
      return NextResponse.json({ error: { message: 'Unauthorized' } }, { status: 401 });
    }

    const { eventId } = await params;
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
      const s3 = getS3Client();
      try {
        await s3.send(new DeleteObjectCommand({ Bucket: S3_BUCKET, Key: existing.cover_photo_s3_key }));
      } catch { /* best effort cleanup */ }
    }

    const s3 = getS3Client();
    const getCmd = new GetObjectCommand({ Bucket: S3_BUCKET, Key: s3Key });
    const coverUrl = await getSignedUrl(s3, getCmd, { expiresIn: 3600 });

    return NextResponse.json({ data: { ...data, cover_url: coverUrl } });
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
    const user = await requireAuth(supabase);
    if (!user) {
      return NextResponse.json({ error: { message: 'Unauthorized' } }, { status: 401 });
    }

    const { eventId } = await params;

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
      try {
        await s3.send(new DeleteObjectCommand({ Bucket: S3_BUCKET, Key: existing.cover_photo_s3_key }));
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
