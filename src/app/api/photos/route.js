import { NextResponse } from 'next/server';
import { getS3Client } from '@/lib/aws/s3';
import { getCachedSignedUrl } from '@/lib/aws/urlCache';
import { getSupabaseServerClient, requireSession } from '@/lib/supabase/server';

const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export async function GET(request) {
  try {
    const supabase = await getSupabaseServerClient();
    const user = await requireSession(supabase);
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
    // ids = comma-separated UUIDs; used by realtime debounced refresh to fetch
    // a specific batch of photos with fresh presigned URLs.
    const idsParam = searchParams.get('ids');
    let ids = null;
    if (idsParam) {
      ids = idsParam
        .split(',')
        .map((s) => s.trim())
        .filter((s) => UUID_REGEX.test(s))
        .slice(0, 50);
      if (ids.length === 0) {
        return NextResponse.json(
          { error: { message: 'No valid IDs provided' } },
          { status: 400 }
        );
      }
    }

    if (!eventId || !UUID_REGEX.test(eventId)) {
      return NextResponse.json(
        { error: { message: 'Valid eventId query parameter is required' } },
        { status: 400 }
      );
    }

    // Total photo count is read from events.photo_count (maintained by the
    // increment_photo_count RPC), so we never run the expensive count: 'exact'
    // here. count: 'exact' on a 20K-row event added ~200ms on every page load.
    let query = supabase
      .from('photos')
      .select('*', { count: 'none' })
      .eq('event_id', eventId)
      .order('created_at', { ascending: true })
      .order('id', { ascending: true });

    if (status) {
      query = query.eq('processing_status', status);
    }

    if (ids) {
      // ID-batch mode: bypass pagination, return matching rows for this event only.
      // event_id filter above prevents cross-event ID leakage.
      query = query.in('id', ids);
    } else if (cursorParam) {
      query = query.limit(limit);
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
      query = query.limit(limit);
      const offset = (page - 1) * limit;
      query = query.range(offset, offset + limit - 1);
    }

    const { data: photos, error } = await query;

    if (error) throw error;

    // Build next cursor from last item (only meaningful in paginated mode)
    const lastPhoto = photos?.at(-1);
    const nextCursor = !ids && lastPhoto && photos.length === limit
      ? Buffer.from(JSON.stringify({ created_at: lastPhoto.created_at, id: lastPhoto.id })).toString('base64url')
      : null;

    const s3 = getS3Client();
    const photosWithUrls = await Promise.all(
      photos.map(async (photo) => {
        const hasThumb = !!photo.thumbnail_url;
        const hasDisplay = !!photo.display_url;

        const [url, thumbnailUrl, displayUrl] = await Promise.all([
          getCachedSignedUrl(s3, photo.s3_key),
          hasThumb ? getCachedSignedUrl(s3, photo.thumbnail_url) : Promise.resolve(null),
          hasDisplay ? getCachedSignedUrl(s3, photo.display_url) : Promise.resolve(null),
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
        // total/totalPages intentionally omitted — clients should read
        // events.photo_count for the authoritative total.
        nextCursor,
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
