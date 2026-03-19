import { NextResponse } from 'next/server';
import { GetObjectCommand } from '@aws-sdk/client-s3';
import { getS3Client, S3_BUCKET } from '@/lib/aws/s3';
import { getSupabaseServerClient, requireAuth } from '@/lib/supabase/server';
import { buildPhotoFilename } from '@/lib/utils/filenameUtils';

export async function GET(request) {
  try {
    const supabase = await getSupabaseServerClient();
    const user = await requireAuth(supabase);
    if (!user) {
      return NextResponse.json({ error: { message: 'Unauthorized' } }, { status: 401 });
    }

    const { searchParams } = new URL(request.url);
    const key = searchParams.get('key');
    const label = searchParams.get('label');

    if (!key) {
      return NextResponse.json(
        { error: { message: 'key query parameter is required' } },
        { status: 400 }
      );
    }

    // Validate the key is within the expected S3 prefix and has no path traversal
    if (!key.startsWith('events/') || key.includes('..')) {
      return NextResponse.json(
        { error: { message: 'Invalid key' } },
        { status: 400 }
      );
    }

    // Verify the user owns the event this key belongs to
    // Key format: events/{eventId}/...
    const eventId = key.split('/')[1];
    if (!eventId) {
      return NextResponse.json({ error: { message: 'Invalid key' } }, { status: 400 });
    }

    const { data: event, error: eventError } = await supabase
      .from('events')
      .select('id, name, date')
      .eq('id', eventId)
      .single();

    if (eventError || !event) {
      return NextResponse.json({ error: { message: 'Forbidden' } }, { status: 403 });
    }

    const s3 = getS3Client();
    const command = new GetObjectCommand({
      Bucket: S3_BUCKET,
      Key: key,
    });

    const s3Response = await s3.send(command);
    const filename = buildPhotoFilename(key, event.name, event.date, label || null);

    return new Response(s3Response.Body, {
      headers: {
        'Content-Type': s3Response.ContentType || 'image/jpeg',
        'Content-Disposition': `attachment; filename="${filename}"`,
        ...(s3Response.ContentLength && { 'Content-Length': String(s3Response.ContentLength) }),
      },
    });
  } catch (error) {
    console.error('Download proxy error:', error);
    return NextResponse.json(
      { error: { message: 'Download failed' } },
      { status: 500 }
    );
  }
}
