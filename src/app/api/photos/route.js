import { NextResponse } from 'next/server';
import { GetObjectCommand } from '@aws-sdk/client-s3';
import { getSignedUrl } from '@aws-sdk/s3-request-presigner';
import { getS3Client, S3_BUCKET } from '@/lib/aws/s3';
import { getSupabaseServerClient, requireAuth } from '@/lib/supabase/server';

export async function GET(request) {
  try {
    const supabase = await getSupabaseServerClient();
    const user = await requireAuth(supabase);
    if (!user) {
      return NextResponse.json({ error: { message: 'Unauthorized' } }, { status: 401 });
    }

    const { searchParams } = new URL(request.url);
    const eventId = searchParams.get('eventId');
    const page = Math.max(1, parseInt(searchParams.get('page'), 10) || 1);
    const limit = Math.min(Math.max(1, parseInt(searchParams.get('limit'), 10) || 50), 100);
    const status = searchParams.get('status');

    if (!eventId) {
      return NextResponse.json(
        { error: { message: 'eventId query parameter is required' } },
        { status: 400 }
      );
    }

    const offset = (page - 1) * limit;

    let query = supabase
      .from('photos')
      .select('*', { count: 'exact' })
      .eq('event_id', eventId)
      .order('date_taken', { ascending: true, nullsFirst: false })
      .order('created_at', { ascending: true })
      .order('id', { ascending: true })
      .range(offset, offset + limit - 1);

    if (status) {
      query = query.eq('processing_status', status);
    }

    const { data: photos, error, count } = await query;

    if (error) throw error;

    const s3 = getS3Client();
    const photosWithUrls = await Promise.all(
      photos.map(async (photo) => {
        // Generate full-resolution signed URL
        const fullCommand = new GetObjectCommand({
          Bucket: S3_BUCKET,
          Key: photo.s3_key,
        });
        const url = await getSignedUrl(s3, fullCommand, { expiresIn: 3600 });

        // Generate thumbnail signed URL if available
        let thumbnailUrl = null;
        if (photo.thumbnail_url) {
          const thumbCommand = new GetObjectCommand({
            Bucket: S3_BUCKET,
            Key: photo.thumbnail_url,
          });
          thumbnailUrl = await getSignedUrl(s3, thumbCommand, { expiresIn: 3600 });
        }

        return { ...photo, url, thumbnailUrl };
      })
    );

    return NextResponse.json({
      data: photosWithUrls,
      pagination: {
        page,
        limit,
        total: count,
        totalPages: Math.ceil(count / limit),
      },
    });
  } catch (error) {
    console.error('Photos GET error:', error);
    return NextResponse.json(
      { error: { message: 'Failed to fetch photos' } },
      { status: 500 }
    );
  }
}
