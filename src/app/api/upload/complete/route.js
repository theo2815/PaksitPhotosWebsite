import { NextResponse } from 'next/server';
import { getSupabaseServerClient, requireSession } from '@/lib/supabase/server';

const MAX_FILES = 200;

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

    if (files.length > MAX_FILES) {
      return NextResponse.json(
        { error: { message: `Maximum ${MAX_FILES} files per batch` } },
        { status: 400 }
      );
    }

    // Validate every s3Key matches the expected prefix and has no path traversal,
    // and that file_hash is a valid SHA-256 hex digest. The (event_id, file_hash)
    // partial UNIQUE index relies on the hash being present and well-formed.
    const expectedPrefix = `events/${eventId}/`;
    for (const file of files) {
      if (!file.s3Key || !file.s3Key.startsWith(expectedPrefix) || file.s3Key.includes('..')) {
        return NextResponse.json(
          { error: { message: 'Invalid s3Key' } },
          { status: 400 }
        );
      }
      if (typeof file.hash !== 'string' || !/^[a-f0-9]{64}$/.test(file.hash)) {
        return NextResponse.json(
          { error: { message: 'Invalid or missing file hash' } },
          { status: 400 }
        );
      }
    }

    // We deliberately do NOT HEAD each S3 key here. The FaceIndexer Lambda
    // (S3 ObjectCreated → SQS) is the source of truth for processing — rows
    // that never receive an upload stay in 'pending' state and are GC'd by
    // the daily cleanup Lambda. MAX_FILES is capped to 200 to bound the
    // worst-case fabricated-row blast radius for this trade-off.
    const rows = files.map((file) => ({
      event_id: eventId,
      s3_key: file.s3Key,
      processing_status: 'pending',
      face_count: 0,
      file_hash: file.hash,
    }));

    // Dedupe within the batch. Two unique indexes exist on `photos`:
    //   - idx_photos_s3_key       UNIQUE(s3_key)
    //   - idx_photos_event_hash   UNIQUE(event_id, file_hash) WHERE hash IS NOT NULL
    // The upsert below targets s3_key only, so a same-batch (event_id,file_hash)
    // collision (e.g. user added the same file twice) would raise 23505 and
    // roll back the entire batch. Collapse those before sending.
    const seenKeys = new Set();
    const seenHashes = new Set();
    const dedupedRows = [];
    for (const row of rows) {
      if (seenKeys.has(row.s3_key)) continue;
      if (seenHashes.has(row.file_hash)) continue;
      seenKeys.add(row.s3_key);
      seenHashes.add(row.file_hash);
      dedupedRows.push(row);
    }

    // Pre-filter against existing DB hashes. Closes the race window where
    // parallel /complete batches in the same upload session both pass
    // /presign's dedup check before either has committed.
    const hashes = dedupedRows.map((r) => r.file_hash);
    const { data: existing } = await supabase
      .from('photos')
      .select('file_hash')
      .eq('event_id', eventId)
      .in('file_hash', hashes);
    const existingHashes = new Set((existing || []).map((r) => r.file_hash));
    const finalRows = dedupedRows.filter((r) => !existingHashes.has(r.file_hash));

    if (finalRows.length === 0) {
      return NextResponse.json({
        inserted: 0,
        total: files.length,
        message: 'All photos were duplicates',
      });
    }

    // ignoreDuplicates: skip rows whose s3_key already exists (unique index).
    // Still useful as a safety net for SQS at-least-once Lambda retries.
    const { data: inserted, error: insertError } = await supabase
      .from('photos')
      .upsert(finalRows, { onConflict: 's3_key', ignoreDuplicates: true })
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
    console.error('Upload complete error:', error.message || error);
    return NextResponse.json(
      { error: { message: 'Failed to register photos' } },
      { status: 500 }
    );
  }
}
