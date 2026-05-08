import { NextResponse } from 'next/server';
import { resolveShareEvent } from '@/lib/share/publicAccess';
import { resolveCoverUrls } from '@/lib/aws/coverUrls';

export async function GET(_request, { params }) {
  try {
    const { token } = await params;
    const result = await resolveShareEvent(token, { requirePasscode: false });
    if (result.error) return result.error;

    const { event } = result;

    let cover = { cover_url: null, cover_thumb_url: null };
    if (event.cover_photo_s3_key) {
      try {
        cover = await resolveCoverUrls(event.cover_photo_s3_key);
      } catch {
        // ignore cover resolution failures
      }
    }

    return NextResponse.json({
      data: {
        id: event.id,
        name: event.name,
        date: event.date,
        location: event.location,
        photo_count: event.photo_count,
        ...cover,
        needsPasscode: !!event.share_passcode_hash,
        expires_at: event.share_expires_at,
      },
    });
  } catch (error) {
    console.error('Public event GET error:', error);
    return NextResponse.json(
      { error: { message: 'Failed to load event' } },
      { status: 500 }
    );
  }
}
