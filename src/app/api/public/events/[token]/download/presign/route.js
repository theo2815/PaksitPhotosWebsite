import { NextResponse } from 'next/server';
import { GetObjectCommand } from '@aws-sdk/client-s3';
import { getSignedUrl } from '@aws-sdk/s3-request-presigner';
import { getS3Client, S3_BUCKET } from '@/lib/aws/s3';
import { resolveShareEvent, checkRateLimits, logRateLimitDenial, getClientIp } from '@/lib/share/publicAccess';
import { buildPhotoFilename } from '@/lib/utils/filenameUtils';

const MAX_KEYS = 500;
const URL_EXPIRY = 600;

export async function POST(request, { params }) {
  try {
    const { token } = await params;
    const ip = getClientIp(request);

    const rl = await checkRateLimits([
      { key: `presign:${token}:${ip}`, limit: 30, windowMs: 60_000,       label: 'per-ip' },
      { key: `presign:${token}`,        limit: 300, windowMs: 60 * 60_000, label: 'per-token' },
    ]);
    if (!rl.ok) {
      logRateLimitDenial('/download/presign', rl.denied, { ip, token });
      return NextResponse.json(
        { error: { message: 'Too many requests. Please wait and try again.' } },
        { status: 429, headers: { 'Retry-After': String(Math.ceil(rl.retryAfterMs / 1000)) } }
      );
    }

    const result = await resolveShareEvent(token);
    if (result.error) return result.error;
    const { event, supabase } = result;

    const { keys } = await request.json();

    if (!Array.isArray(keys) || keys.length === 0) {
      return NextResponse.json({ error: { message: 'keys array is required' } }, { status: 400 });
    }
    if (keys.length > MAX_KEYS) {
      return NextResponse.json({ error: { message: `Maximum ${MAX_KEYS} keys per request` } }, { status: 400 });
    }

    const expectedPrefix = `events/${event.id}/`;
    for (const key of keys) {
      if (typeof key !== 'string' || !key.startsWith(expectedPrefix) || key.includes('..')) {
        return NextResponse.json({ error: { message: 'Invalid key' } }, { status: 400 });
      }
    }

    // Verify each key actually corresponds to a photo of this event
    // (prevents enumeration of arbitrary objects under the prefix).
    const { data: photos, error: dbError } = await supabase
      .from('photos')
      .select('s3_key')
      .eq('event_id', event.id)
      .in('s3_key', keys);

    if (dbError) throw dbError;

    const validKeys = new Set((photos || []).map((p) => p.s3_key));
    if (validKeys.size !== keys.length) {
      return NextResponse.json({ error: { message: 'One or more keys are invalid for this event' } }, { status: 403 });
    }

    const s3 = getS3Client();

    const urls = await Promise.all(
      keys.map(async (key) => {
        const filename = buildPhotoFilename(key, event.name, event.date);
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
    console.error('Public presign error:', error);
    return NextResponse.json(
      { error: { message: 'Failed to generate download URLs' } },
      { status: 500 }
    );
  }
}
