import { NextResponse } from 'next/server';
import { GetObjectCommand } from '@aws-sdk/client-s3';
import { getSignedUrl } from '@aws-sdk/s3-request-presigner';
import { getS3Client, S3_BUCKET } from '@/lib/aws/s3';
import { getSupabaseServerClient, requireSession } from '@/lib/supabase/server';
import { buildPhotoFilename } from '@/lib/utils/filenameUtils';

const MAX_KEYS = 500; // presign limit per request
const URL_EXPIRY = 600; // 10 minutes

export async function POST(request) {
  try {
    const supabase = await getSupabaseServerClient();
    const user = await requireSession(supabase);
    if (!user) {
      return NextResponse.json({ error: { message: 'Unauthorized' } }, { status: 401 });
    }

    const { keys, label } = await request.json();

    if (!Array.isArray(keys) || keys.length === 0) {
      return NextResponse.json(
        { error: { message: 'keys array is required' } },
        { status: 400 }
      );
    }

    if (keys.length > MAX_KEYS) {
      return NextResponse.json(
        { error: { message: `Maximum ${MAX_KEYS} keys per request` } },
        { status: 400 }
      );
    }

    for (const key of keys) {
      if (typeof key !== 'string' || !key.startsWith('events/') || key.includes('..')) {
        return NextResponse.json(
          { error: { message: 'Invalid key' } },
          { status: 400 }
        );
      }
    }

    // Verify the requesting user owns all events referenced by the keys.
    // Key format: events/{eventId}/... — extract unique event IDs.
    const eventIds = [...new Set(keys.map((k) => k.split('/')[1]).filter(Boolean))];
    const { data: ownedEvents, error: ownershipError } = await supabase
      .from('events')
      .select('id, name, date')
      .in('id', eventIds);

    if (ownershipError || !ownedEvents || ownedEvents.length !== eventIds.length) {
      return NextResponse.json({ error: { message: 'Forbidden' } }, { status: 403 });
    }

    // Defense-in-depth: verify each requested key actually corresponds to a
    // photo row in this event. Prevents enumerating arbitrary objects under
    // the events/<id>/ prefix (e.g., orphaned files Lambda hasn't cleaned up).
    const ownedEventIds = ownedEvents.map((e) => e.id);
    const { data: validPhotos, error: photosErr } = await supabase
      .from('photos')
      .select('s3_key')
      .in('event_id', ownedEventIds)
      .in('s3_key', keys);
    if (photosErr) throw photosErr;
    const validSet = new Set((validPhotos || []).map((p) => p.s3_key));
    if (validSet.size !== keys.length) {
      return NextResponse.json(
        { error: { message: 'One or more keys are invalid for this event' } },
        { status: 403 }
      );
    }

    // Build a lookup map so we can resolve event metadata per key in O(1)
    const eventMap = new Map(ownedEvents.map((e) => [e.id, e]));

    const s3 = getS3Client();

    const urls = await Promise.all(
      keys.map(async (key) => {
        const eventId = key.split('/')[1];
        const event = eventMap.get(eventId);
        const filename = buildPhotoFilename(key, event?.name, event?.date, label || null);
        const command = new GetObjectCommand({
          Bucket: S3_BUCKET,
          Key: key,
          ResponseContentDisposition: `attachment; filename="${filename}"`,
        });
        const url = await getSignedUrl(s3, command, { expiresIn: URL_EXPIRY });
        return { key, url, filename };
      })
    );

    return NextResponse.json({ urls });
  } catch (error) {
    console.error('Presign error:', error);
    return NextResponse.json(
      { error: { message: 'Failed to generate download URLs' } },
      { status: 500 }
    );
  }
}
