import { NextResponse } from 'next/server';
import { getSupabaseServerClient, requireAuth } from '@/lib/supabase/server';

export async function POST(request) {
  try {
    const supabase = await getSupabaseServerClient();
    const user = await requireAuth(supabase);
    if (!user) {
      return NextResponse.json({ error: { message: 'Unauthorized' } }, { status: 401 });
    }

    const { eventId, files } = await request.json();

    if (!eventId || !Array.isArray(files) || files.length === 0) {
      return NextResponse.json(
        { error: { message: 'eventId and files array are required' } },
        { status: 400 }
      );
    }

    // Validate every s3Key matches the expected prefix and has no path traversal
    const expectedPrefix = `events/${eventId}/`;
    for (const file of files) {
      if (!file.s3Key || !file.s3Key.startsWith(expectedPrefix) || file.s3Key.includes('..')) {
        return NextResponse.json(
          { error: { message: 'Invalid s3Key' } },
          { status: 400 }
        );
      }
    }

    const rows = files.map((file) => ({
      event_id: eventId,
      s3_key: file.s3Key,
      processing_status: 'pending',
      face_count: 0,
      ...(file.hash ? { file_hash: file.hash } : {}),
    }));

    // ignoreDuplicates: skip rows whose s3_key already exists (unique index)
    const { data: inserted, error: insertError } = await supabase
      .from('photos')
      .upsert(rows, { onConflict: 's3_key', ignoreDuplicates: true })
      .select('id');

    if (insertError) throw insertError;

    await supabase.rpc('increment_photo_count', {
      target_event_id: eventId,
      amount: inserted.length,
    });

    return NextResponse.json({
      inserted: inserted.length,
      total: files.length,
      message: 'Photos queued for processing',
    });
  } catch (error) {
    console.error('Upload complete error:', error);
    return NextResponse.json(
      { error: { message: 'Failed to register photos' } },
      { status: 500 }
    );
  }
}
