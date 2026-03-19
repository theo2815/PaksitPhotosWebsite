import { NextResponse } from 'next/server';
import { GetObjectCommand } from '@aws-sdk/client-s3';
import { getSignedUrl } from '@aws-sdk/s3-request-presigner';
import { getS3Client, S3_BUCKET } from '@/lib/aws/s3';
import { getSupabaseServerClient, requireAuth } from '@/lib/supabase/server';

const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

// 30-minute presigned URL cache: avoids regenerating identical URLs on every page request.
// windowSlot = Math.floor(Date.now() / 1_800_000) changes every 30 min.
const urlCache = new Map();
let lastWindowSlot = 0;

async function getCachedUrl(s3, key, windowSlot) {
  // Purge stale entries when the window slot changes
  if (windowSlot !== lastWindowSlot) {
    urlCache.clear();
    lastWindowSlot = windowSlot;
  }
  const cacheKey = `${key}:${windowSlot}`;
  if (urlCache.has(cacheKey)) return urlCache.get(cacheKey);
  const url = await getSignedUrl(s3, new GetObjectCommand({ Bucket: S3_BUCKET, Key: key }), { expiresIn: 3600 });
  urlCache.set(cacheKey, url);
  if (urlCache.size > 5000) {
    const firstKey = urlCache.keys().next().value;
    urlCache.delete(firstKey);
  }
  return url;
}

export async function GET(request) {
  try {
    const supabase = await getSupabaseServerClient();
    const user = await requireAuth(supabase);
    if (!user) {
      return NextResponse.json({ error: { message: 'Unauthorized' } }, { status: 401 });
    }

    const { searchParams } = new URL(request.url);
    const eventId = searchParams.get('eventId');
    const limit = Math.min(Math.max(1, parseInt(searchParams.get('limit'), 10) || 50), 100);
    const status = searchParams.get('status');
    // cursor = base64url-encoded JSON { created_at, id } of the last item from previous page
    const cursorParam = searchParams.get('cursor');
    // page kept for backward compat when cursor is absent
    const page = Math.max(1, parseInt(searchParams.get('page'), 10) || 1);

    if (!eventId || !UUID_REGEX.test(eventId)) {
      return NextResponse.json(
        { error: { message: 'Valid eventId query parameter is required' } },
        { status: 400 }
      );
    }

    let query = supabase
      .from('photos')
      .select('*', { count: cursorParam ? 'none' : 'exact' }) // skip count on cursor pages (expensive)
      .eq('event_id', eventId)
      .order('created_at', { ascending: true })
      .order('id', { ascending: true })
      .limit(limit);

    if (status) {
      query = query.eq('processing_status', status);
    }

    if (cursorParam) {
      // Cursor-based: skip OFFSET, use keyset filtering for O(1) page access
      try {
        const { created_at, id } = JSON.parse(
          Buffer.from(cursorParam, 'base64url').toString('utf8')
        );
        // Validate cursor fields to prevent PostgREST filter injection
        const ISO_REGEX = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d+)?(Z|[+-]\d{2}:\d{2})?$/;
        if (!ISO_REGEX.test(created_at) || !UUID_REGEX.test(id)) {
          return NextResponse.json(
            { error: { message: 'Invalid cursor' } },
            { status: 400 }
          );
        }
        query = query.or(
          `created_at.gt.${created_at},and(created_at.eq.${created_at},id.gt.${id})`
        );
      } catch {
        return NextResponse.json(
          { error: { message: 'Invalid cursor' } },
          { status: 400 }
        );
      }
    } else {
      // Offset fallback for first page and backward compat
      const offset = (page - 1) * limit;
      query = query.range(offset, offset + limit - 1);
    }

    const { data: photos, error, count } = await query;

    if (error) throw error;

    // Build next cursor from last item
    const lastPhoto = photos?.at(-1);
    const nextCursor = lastPhoto && photos.length === limit
      ? Buffer.from(JSON.stringify({ created_at: lastPhoto.created_at, id: lastPhoto.id })).toString('base64url')
      : null;

    const s3 = getS3Client();
    const windowSlot = Math.floor(Date.now() / 1_800_000);
    const photosWithUrls = await Promise.all(
      photos.map(async (photo) => {
        const hasThumb = !!photo.thumbnail_url;
        const hasDisplay = !!photo.display_url;

        const [url, thumbnailUrl, displayUrl] = await Promise.all([
          getCachedUrl(s3, photo.s3_key, windowSlot),
          hasThumb ? getCachedUrl(s3, photo.thumbnail_url, windowSlot) : Promise.resolve(null),
          hasDisplay ? getCachedUrl(s3, photo.display_url, windowSlot) : Promise.resolve(null),
        ]);

        return {
          ...photo,
          url,
          thumbnailUrl,
          displayUrl,
        };
      })
    );

    return NextResponse.json({
      data: photosWithUrls,
      pagination: {
        page,
        limit,
        total: count,                          // null on cursor pages (omit for performance)
        totalPages: count != null ? Math.ceil(count / limit) : null,
        nextCursor,                            // null when no more pages
        hasMore: nextCursor !== null,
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
