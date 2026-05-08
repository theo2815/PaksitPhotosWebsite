import { NextResponse } from 'next/server';
import { getSupabaseServerClient, requireSession } from '@/lib/supabase/server';
import { generateShareToken } from '@/lib/share/token';

const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export async function POST(request, { params }) {
  try {
    const supabase = await getSupabaseServerClient();
    const user = await requireSession(supabase);
    if (!user) {
      return NextResponse.json({ error: { message: 'Unauthorized' } }, { status: 401 });
    }

    const { eventId } = await params;
    if (!UUID_REGEX.test(eventId)) {
      return NextResponse.json({ error: { message: 'Invalid event ID' } }, { status: 400 });
    }

    const newToken = generateShareToken();

    const { data, error } = await supabase
      .from('events')
      .update({ share_token: newToken })
      .eq('id', eventId)
      .select('id, share_token')
      .single();

    if (error) {
      if (error.code === 'PGRST116') {
        return NextResponse.json({ error: { message: 'Event not found' } }, { status: 404 });
      }
      throw error;
    }

    return NextResponse.json({ data });
  } catch (error) {
    console.error('Share token rotate error:', error);
    return NextResponse.json(
      { error: { message: 'Failed to rotate share token' } },
      { status: 500 }
    );
  }
}
