import { NextResponse } from 'next/server';
import { PutObjectCommand } from '@aws-sdk/client-s3';
import { getSignedUrl } from '@aws-sdk/s3-request-presigner';
import { getS3Client, S3_BUCKET } from '@/lib/aws/s3';
import { getSupabaseServerClient, requireSession } from '@/lib/supabase/server';

export async function POST(request) {
  try {
    const supabase = await getSupabaseServerClient();
    const user = await requireSession(supabase);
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

    const ALLOWED_TYPES = ['image/jpeg', 'image/png', 'image/webp', 'image/heic', 'image/heif'];
    const MAX_FILES_PER_REQUEST = 500;
    const MAX_FILE_SIZE = 50 * 1024 * 1024; // 50 MB

    if (files.length > MAX_FILES_PER_REQUEST) {
      return NextResponse.json(
        { error: { message: `Maximum ${MAX_FILES_PER_REQUEST} files per request` } },
        { status: 400 }
      );
    }

    const invalidFile = files.find((f) => !ALLOWED_TYPES.includes(f.type));
    if (invalidFile) {
      return NextResponse.json(
        { error: { message: `Unsupported file type: ${invalidFile.type}. Allowed: JPEG, PNG, WebP, HEIC` } },
        { status: 400 }
      );
    }

    const oversizedFile = files.find((f) => typeof f.size === 'number' && f.size > MAX_FILE_SIZE);
    if (oversizedFile) {
      return NextResponse.json(
        { error: { message: `File "${oversizedFile.name}" exceeds the 50 MB size limit` } },
        { status: 400 }
      );
    }

    const { data: event, error: eventError } = await supabase
      .from('events')
      .select('id')
      .eq('id', eventId)
      .single();

    if (eventError || !event) {
      return NextResponse.json(
        { error: { message: 'Event not found' } },
        { status: 404 }
      );
    }

    const s3 = getS3Client();

    // Collect hashes for duplicate check (only if client provided them)
    const hashes = files.map((f) => f.hash).filter(Boolean);
    let existingHashes = new Set();

    if (hashes.length > 0) {
      const { data: dupes } = await supabase
        .from('photos')
        .select('file_hash')
        .eq('event_id', eventId)
        .in('file_hash', hashes);

      if (dupes) {
        existingHashes = new Set(dupes.map((d) => d.file_hash));
      }
    }

    const urls = [];
    const duplicates = [];

    await Promise.all(
      files.map(async (file) => {
        const { name, type, hash } = file;

        // If hash was provided and already exists in this event, flag as duplicate
        if (hash && existingHashes.has(hash)) {
          duplicates.push({ filename: name, hash });
          return;
        }

        const safeName = name.replace(/[^a-zA-Z0-9._-]/g, '_');
        const uniqueId = crypto.randomUUID();
        const s3Key = `events/${eventId}/${uniqueId}_${safeName}`;

        const command = new PutObjectCommand({
          Bucket: S3_BUCKET,
          Key: s3Key,
          ContentType: type,
          ContentLength: file.size, // enforce declared file size server-side
        });

        const uploadUrl = await getSignedUrl(s3, command, { expiresIn: 1800 }); // 30 minutes

        urls.push({
          filename: name,
          s3Key,
          uploadUrl,
          contentType: type,
          hash: hash || null,
        });
      })
    );

    return NextResponse.json({ urls, duplicates });
  } catch (error) {
    console.error('Presign error:', error);
    return NextResponse.json(
      { error: { message: 'Failed to generate presigned URLs' } },
      { status: 500 }
    );
  }
}
