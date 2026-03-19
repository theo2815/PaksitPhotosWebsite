import { NextResponse } from 'next/server';
import { DeleteObjectCommand, DeleteObjectsCommand, GetObjectCommand, ListObjectsV2Command } from '@aws-sdk/client-s3';
import { getSignedUrl } from '@aws-sdk/s3-request-presigner';
import { DeleteFacesCommand } from '@aws-sdk/client-rekognition';
import { getS3Client, S3_BUCKET } from '@/lib/aws/s3';
import { getRekognitionClient, FACE_COLLECTION_ID } from '@/lib/aws/rekognition';
import { getSupabaseServerClient, requireAuth } from '@/lib/supabase/server';
import { resolveCoverUrls } from '@/lib/aws/coverUrls';

const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export async function GET(request, { params }) {
  try {
    const supabase = await getSupabaseServerClient();
    
    const user = await requireAuth(supabase);
    if (!user) {
      return NextResponse.json({ error: { message: 'Unauthorized' } }, { status: 401 });
    }

    const { eventId } = await params;
    if (!UUID_REGEX.test(eventId)) {
      return NextResponse.json({ error: { message: 'Invalid event ID' } }, { status: 400 });
    }

    const { data, error } = await supabase
      .from('events')
      .select('*')
      .eq('id', eventId)
      .single();

    if (error) {
      if (error.code === 'PGRST116') {
        return NextResponse.json({ error: { message: 'Event not found' } }, { status: 404 });
      }
      throw error;
    }

    let eventData = data;
    if (data.cover_photo_s3_key) {
      try {
        const urls = await resolveCoverUrls(data.cover_photo_s3_key);
        eventData = { ...data, ...urls };
      } catch {
        eventData = { ...data, cover_url: null, cover_thumb_url: null };
      }
    } else {
      eventData = { ...data, cover_url: null, cover_thumb_url: null };
    }

    return NextResponse.json({ data: eventData });
  } catch (error) {
    console.error('Event GET error:', error);
    return NextResponse.json(
      { error: { message: 'Failed to fetch event' } },
      { status: 500 }
    );
  }
}

export async function PUT(request, { params }) {
  try {
    const supabase = await getSupabaseServerClient();
    
    const user = await requireAuth(supabase);
    if (!user) {
      return NextResponse.json({ error: { message: 'Unauthorized' } }, { status: 401 });
    }

    const { eventId } = await params;
    if (!UUID_REGEX.test(eventId)) {
      return NextResponse.json({ error: { message: 'Invalid event ID' } }, { status: 400 });
    }
    const body = await request.json();

    const ALLOWED_FIELDS = ['name', 'date', 'location', 'status'];
    const updateData = {};
    for (const key of ALLOWED_FIELDS) {
      if (key in body) updateData[key] = body[key];
    }

    // Validate individual fields
    if ('name' in updateData) {
      if (typeof updateData.name !== 'string' || updateData.name.trim().length === 0 || updateData.name.trim().length > 200) {
        return NextResponse.json(
          { error: { message: 'Name must be between 1 and 200 characters' } },
          { status: 400 }
        );
      }
      updateData.name = updateData.name.trim();
    }
    if ('date' in updateData) {
      if (!/^\d{4}-\d{2}-\d{2}$/.test(updateData.date) || isNaN(Date.parse(updateData.date))) {
        return NextResponse.json(
          { error: { message: 'Date must be a valid YYYY-MM-DD format' } },
          { status: 400 }
        );
      }
    }
    if ('location' in updateData) {
      updateData.location = updateData.location ? String(updateData.location).trim().slice(0, 500) || null : null;
    }
    if ('status' in updateData) {
      const VALID_STATUSES = ['draft', 'active', 'archived'];
      if (!VALID_STATUSES.includes(updateData.status)) {
        return NextResponse.json(
          { error: { message: 'Status must be one of: draft, active, archived' } },
          { status: 400 }
        );
      }
    }

    if (Object.keys(updateData).length === 0) {
      return NextResponse.json(
        { error: { message: 'No valid fields to update' } },
        { status: 400 }
      );
    }

    const { data, error } = await supabase
      .from('events')
      .update(updateData)
      .eq('id', eventId)
      .select()
      .single();

    if (error) throw error;

    return NextResponse.json({ data });
  } catch (error) {
    console.error('Event PUT error:', error);
    return NextResponse.json(
      { error: { message: 'Failed to update event' } },
      { status: 500 }
    );
  }
}

export async function DELETE(request, { params }) {
  try {
    const supabase = await getSupabaseServerClient();
    
    const user = await requireAuth(supabase);
    if (!user) {
      return NextResponse.json({ error: { message: 'Unauthorized' } }, { status: 401 });
    }

    const { eventId } = await params;
    if (!UUID_REGEX.test(eventId)) {
      return NextResponse.json({ error: { message: 'Invalid event ID' } }, { status: 400 });
    }

    // 1. Collect all face IDs for Rekognition cleanup (paginated to avoid PostgREST row limit)
    const faceIds = [];
    const PAGE_SIZE = 1000;
    let offset = 0;
    while (true) {
      const { data: batch } = await supabase
        .from('face_mappings')
        .select('face_id, photos!inner(event_id)')
        .eq('photos.event_id', eventId)
        .range(offset, offset + PAGE_SIZE - 1);
      if (!batch || batch.length === 0) break;
      for (const m of batch) {
        if (m.face_id) faceIds.push(m.face_id);
      }
      if (batch.length < PAGE_SIZE) break;
      offset += PAGE_SIZE;
    }

    // 2. Delete faces from Rekognition (max 4096 per call)
    if (faceIds.length > 0) {
      const rekognition = getRekognitionClient();
      for (let i = 0; i < faceIds.length; i += 4096) {
        const batch = faceIds.slice(i, i + 4096);
        await rekognition.send(new DeleteFacesCommand({
          CollectionId: FACE_COLLECTION_ID,
          FaceIds: batch,
        }));
      }
    }

    // 3. Delete all S3 objects under events/, thumbnails/, and covers/ for this event
    const s3 = getS3Client();
    const prefixes = [`events/${eventId}/`, `thumbnails/${eventId}/`, `display/${eventId}/`, `covers/${eventId}/`, `covers-thumb/${eventId}/`, `covers-display/${eventId}/`];

    for (const prefix of prefixes) {
      let continuationToken;
      do {
        const listResult = await s3.send(new ListObjectsV2Command({
          Bucket: S3_BUCKET,
          Prefix: prefix,
          ContinuationToken: continuationToken,
        }));

        const objects = listResult.Contents;
        if (objects && objects.length > 0) {
          await s3.send(new DeleteObjectsCommand({
            Bucket: S3_BUCKET,
            Delete: { Objects: objects.map((o) => ({ Key: o.Key })) },
          }));
        }

        continuationToken = listResult.IsTruncated ? listResult.NextContinuationToken : undefined;
      } while (continuationToken);
    }

    // 4. Delete event (cascades to photos + face_mappings in DB)
    const { error } = await supabase
      .from('events')
      .delete()
      .eq('id', eventId);

    if (error) throw error;

    return new NextResponse(null, { status: 204 });
  } catch (error) {
    console.error('Event DELETE error:', error);
    return NextResponse.json(
      { error: { message: 'Failed to delete event' } },
      { status: 500 }
    );
  }
}
