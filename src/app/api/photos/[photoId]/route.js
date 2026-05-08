import { NextResponse } from 'next/server';
import { DeleteObjectCommand, GetObjectCommand } from '@aws-sdk/client-s3';
import { getSignedUrl } from '@aws-sdk/s3-request-presigner';
import { DeleteFacesCommand } from '@aws-sdk/client-rekognition';
import { getS3Client, S3_BUCKET } from '@/lib/aws/s3';
import { getRekognitionClient, FACE_COLLECTION_ID } from '@/lib/aws/rekognition';
import { getSupabaseServerClient, requireSession } from '@/lib/supabase/server';

const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export async function GET(request, { params }) {
  try {
    const supabase = await getSupabaseServerClient();
    const user = await requireSession(supabase);
    if (!user) {
      return NextResponse.json({ error: { message: 'Unauthorized' } }, { status: 401 });
    }

    const { photoId } = await params;
    if (!UUID_REGEX.test(photoId)) {
      return NextResponse.json({ error: { message: 'Invalid photo ID' } }, { status: 400 });
    }

    const { data: photo, error } = await supabase
      .from('photos')
      .select('*, face_mappings(*)')
      .eq('id', photoId)
      .single();

    if (error) {
      if (error.code === 'PGRST116') {
        return NextResponse.json({ error: { message: 'Photo not found' } }, { status: 404 });
      }
      throw error;
    }

    const s3 = getS3Client();
    const command = new GetObjectCommand({
      Bucket: S3_BUCKET,
      Key: photo.s3_key,
    });
    const url = await getSignedUrl(s3, command, { expiresIn: 3600 });

    return NextResponse.json({ data: { ...photo, url } });
  } catch (error) {
    console.error('Photo GET error:', error);
    return NextResponse.json(
      { error: { message: 'Failed to fetch photo' } },
      { status: 500 }
    );
  }
}

export async function DELETE(request, { params }) {
  try {
    const supabase = await getSupabaseServerClient();
    const user = await requireSession(supabase);
    if (!user) {
      return NextResponse.json({ error: { message: 'Unauthorized' } }, { status: 401 });
    }

    const { photoId } = await params;
    if (!UUID_REGEX.test(photoId)) {
      return NextResponse.json({ error: { message: 'Invalid photo ID' } }, { status: 400 });
    }

    const { data: photo, error: fetchError } = await supabase
      .from('photos')
      .select('*, face_mappings(face_id)')
      .eq('id', photoId)
      .single();

    if (fetchError) {
      if (fetchError.code === 'PGRST116') {
        return NextResponse.json({ error: { message: 'Photo not found' } }, { status: 404 });
      }
      throw fetchError;
    }

    const s3 = getS3Client();
    // Delete original, thumbnail, and display image from S3
    const deleteKeys = [{ Key: photo.s3_key }];
    if (photo.thumbnail_url) {
      deleteKeys.push({ Key: photo.thumbnail_url });
    }
    if (photo.display_url) {
      deleteKeys.push({ Key: photo.display_url });
    }
    await Promise.all(
      deleteKeys.map((obj) =>
        s3.send(new DeleteObjectCommand({ Bucket: S3_BUCKET, Key: obj.Key }))
      )
    );

    const faceIds = photo.face_mappings?.map((m) => m.face_id).filter(Boolean);
    if (faceIds && faceIds.length > 0) {
      const rekognition = getRekognitionClient();
      await rekognition.send(new DeleteFacesCommand({
        CollectionId: FACE_COLLECTION_ID,
        FaceIds: faceIds,
      }));
    }

    await supabase.from('photos').delete().eq('id', photoId);

    // Clear dangling cover reference if this photo was the event's cover
    await supabase
      .from('events')
      .update({ cover_photo_s3_key: null })
      .eq('id', photo.event_id)
      .eq('cover_photo_s3_key', photo.s3_key);

    await supabase.rpc('increment_photo_count', {
      target_event_id: photo.event_id,
      amount: -1,
    });

    return new NextResponse(null, { status: 204 });
  } catch (error) {
    console.error('Photo DELETE error:', error);
    return NextResponse.json(
      { error: { message: 'Failed to delete photo' } },
      { status: 500 }
    );
  }
}
