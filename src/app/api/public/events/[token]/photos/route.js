import { NextResponse } from 'next/server';
import { getS3Client } from '@/lib/aws/s3';
import { getCachedSignedUrl } from '@/lib/aws/urlCache';
import { resolveShareEvent, checkRateLimits, logRateLimitDenial, getClientIp } from '@/lib/share/publicAccess';

const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const ISO_REGEX = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d+)?(Z|[+-]\d{2}:\d{2})?$/;

export async function GET(request, { params }) {
  try {
    const { token } = await params;
    const result = await resolveShareEvent(token);
    if (result.error) return result.error;

    const { event, supabase } = result;

    const ip = getClientIp(request);
    const rl = await checkRateLimits([
      { key: `photos:${token}:${ip}`, limit: 60,   windowMs: 60_000,       label: 'per-ip' },
      { key: `photos:${token}`,        limit: 2000, windowMs: 60 * 60_000, label: 'per-token' },
    ]);
    if (!rl.ok) {
      logRateLimitDenial('/photos', rl.denied, { ip, token });
      return NextResponse.json(
        { error: { message: 'Too many requests. Please wait a moment and try again.' } },
        { status: 429, headers: { 'Retry-After': String(Math.ceil(rl.retryAfterMs / 1000)) } }
      );
    }

    const { searchParams } = new URL(request.url);
    const limit = Math.min(Math.max(1, parseInt(searchParams.get('limit'), 10) || 50), 100);
    const cursorParam = searchParams.get('cursor');

    let query = supabase
      .from('photos')
      .select('*', { count: cursorParam ? 'none' : 'exact' })
      .eq('event_id', event.id)
      .eq('processing_status', 'done')
      .order('created_at', { ascending: true })
      .order('id', { ascending: true })
      .limit(limit);

    if (cursorParam) {
      try {
        const { created_at, id } = JSON.parse(
          Buffer.from(cursorParam, 'base64url').toString('utf8')
        );
        if (!ISO_REGEX.test(created_at) || !UUID_REGEX.test(id)) {
          return NextResponse.json({ error: { message: 'Invalid cursor' } }, { status: 400 });
        }
        query = query.or(
          `created_at.gt.${created_at},and(created_at.eq.${created_at},id.gt.${id})`
        );
      } catch {
        return NextResponse.json({ error: { message: 'Invalid cursor' } }, { status: 400 });
      }
    }

    const { data: photos, error, count } = await query;
    if (error) throw error;

    const lastPhoto = photos?.at(-1);
    const nextCursor = lastPhoto && photos.length === limit
      ? Buffer.from(JSON.stringify({ created_at: lastPhoto.created_at, id: lastPhoto.id })).toString('base64url')
      : null;

    const s3 = getS3Client();
    const photosWithUrls = await Promise.all(
      (photos || []).map(async (photo) => {
        const hasThumb = !!photo.thumbnail_url;
        const hasDisplay = !!photo.display_url;
        const [url, thumbnailUrl, displayUrl] = await Promise.all([
          getCachedSignedUrl(s3, photo.s3_key),
          hasThumb ? getCachedSignedUrl(s3, photo.thumbnail_url) : Promise.resolve(null),
          hasDisplay ? getCachedSignedUrl(s3, photo.display_url) : Promise.resolve(null),
        ]);
        return {
          id: photo.id,
          event_id: photo.event_id,
          s3_key: photo.s3_key,
          thumbnail_url: photo.thumbnail_url,
          display_url: photo.display_url,
          face_count: photo.face_count,
          created_at: photo.created_at,
          url,
          thumbnailUrl,
          displayUrl,
        };
      })
    );

    return NextResponse.json({
      data: photosWithUrls,
      pagination: {
        limit,
        total: count ?? null,
        nextCursor,
        hasMore: nextCursor !== null,
      },
    });
  } catch (error) {
    console.error('Public photos GET error:', error);
    return NextResponse.json(
      { error: { message: 'Failed to load photos' } },
      { status: 500 }
    );
  }
}
