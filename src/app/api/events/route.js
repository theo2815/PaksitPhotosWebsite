import { NextResponse } from 'next/server';
import { GetObjectCommand } from '@aws-sdk/client-s3';
import { getSignedUrl } from '@aws-sdk/s3-request-presigner';
import { getS3Client, S3_BUCKET } from '@/lib/aws/s3';
import { getSupabaseServerClient, requireAuth } from '@/lib/supabase/server';

export async function GET(request) {
  try {
    const supabase = await getSupabaseServerClient();
    
    if (!supabase) {
      return NextResponse.json(
        { error: { message: 'Supabase client initialization failed' } },
        { status: 500 }
      );
    }

    const user = await requireAuth(supabase);
    if (!user) {
      return NextResponse.json({ error: { message: 'Unauthorized' } }, { status: 401 });
    }

    const { searchParams } = new URL(request.url);
    const status = searchParams.get('status');
    const query = searchParams.get('q');
    const page = Math.max(1, parseInt(searchParams.get('page'), 10) || 1);
    const limit = Math.min(Math.max(1, parseInt(searchParams.get('limit'), 10) || 20), 50);

    const offset = (page - 1) * limit;

    let dbQuery = supabase
      .from('events')
      .select('*', { count: 'exact' })
      .order('created_at', { ascending: false })
      .range(offset, offset + limit - 1);

    if (status) {
      dbQuery = dbQuery.eq('status', status);
    }
    
    if (query) {
      const escaped = query.replace(/[%_\\]/g, '\\$&');
      dbQuery = dbQuery.ilike('name', `%${escaped}%`);
    }

    const { data, error, count } = await dbQuery;

    if (error) throw error;

    const s3 = getS3Client();
    const eventsWithCovers = await Promise.all(
      data.map(async (event) => {
        if (event.cover_photo_s3_key) {
          try {
            const command = new GetObjectCommand({ Bucket: S3_BUCKET, Key: event.cover_photo_s3_key });
            const cover_url = await getSignedUrl(s3, command, { expiresIn: 3600 });
            return { ...event, cover_url };
          } catch {
            return { ...event, cover_url: null };
          }
        }
        return { ...event, cover_url: null };
      })
    );

    return NextResponse.json({
      data: eventsWithCovers,
      pagination: {
        page,
        limit,
        total: count,
        totalPages: Math.ceil(count / limit),
      },
    });
  } catch (error) {
    console.error('Events GET error:', error);
    return NextResponse.json(
      { error: { message: 'Failed to fetch events' } },
      { status: 500 }
    );
  }
}

export async function POST(request) {
  try {
    const supabase = await getSupabaseServerClient();
    
    if (!supabase) {
      return NextResponse.json(
        { error: { message: 'Supabase client initialization failed' } },
        { status: 500 }
      );
    }

    const user = await requireAuth(supabase);
    if (!user) {
      return NextResponse.json({ error: { message: 'Unauthorized' } }, { status: 401 });
    }

    const body = await request.json();
    
    if (!body.name || typeof body.name !== 'string' || !body.date) {
      return NextResponse.json(
        { error: { message: 'Name and date are required' } },
        { status: 400 }
      );
    }

    const name = body.name.trim();
    if (name.length === 0 || name.length > 200) {
      return NextResponse.json(
        { error: { message: 'Name must be between 1 and 200 characters' } },
        { status: 400 }
      );
    }

    if (!/^\d{4}-\d{2}-\d{2}$/.test(body.date) || isNaN(Date.parse(body.date))) {
      return NextResponse.json(
        { error: { message: 'Date must be a valid YYYY-MM-DD format' } },
        { status: 400 }
      );
    }

    const location = body.location ? String(body.location).trim().slice(0, 500) || null : null;
    const VALID_STATUSES = ['draft', 'active', 'archived'];
    const status = VALID_STATUSES.includes(body.status) ? body.status : 'draft';

    const { data, error } = await supabase
      .from('events')
      .insert([
        {
          name,
          date: body.date,
          location,
          status,
        }
      ])
      .select()
      .single();

    if (error) throw error;

    return NextResponse.json({ data }, { status: 201 });
  } catch (error) {
    console.error('Events POST error:', error);
    return NextResponse.json(
      { error: { message: 'Failed to create event' } },
      { status: 500 }
    );
  }
}
