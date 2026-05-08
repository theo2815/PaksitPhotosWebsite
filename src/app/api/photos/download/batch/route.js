import { NextResponse } from 'next/server';
import { GetObjectCommand, HeadObjectCommand } from '@aws-sdk/client-s3';
import { getS3Client, S3_BUCKET } from '@/lib/aws/s3';
import { getSupabaseServerClient, requireSession } from '@/lib/supabase/server';
import archiver from 'archiver';
import { PassThrough, Readable } from 'stream';
import { buildPhotoFilename, deduplicateFilename } from '@/lib/utils/filenameUtils';

const MAX_KEYS = 500; // hard limit per batch
const CONCURRENCY = 10; // parallel S3 fetches inside the ZIP stream

export async function POST(request) {
  try {
    const supabase = await getSupabaseServerClient();
    const user = await requireSession(supabase);
    if (!user) {
      return NextResponse.json({ error: { message: 'Unauthorized' } }, { status: 401 });
    }

    const body = await request.json();
    const { keys, filename } = body;

    if (!Array.isArray(keys) || keys.length === 0) {
      return NextResponse.json(
        { error: { message: 'keys array is required' } },
        { status: 400 }
      );
    }

    if (keys.length > MAX_KEYS) {
      return NextResponse.json(
        { error: { message: `Maximum ${MAX_KEYS} files per batch` } },
        { status: 400 }
      );
    }

    // Validate all keys are within the expected S3 prefix
    for (const key of keys) {
      if (typeof key !== 'string' || !key.startsWith('events/') || key.includes('..')) {
        return NextResponse.json(
          { error: { message: 'Invalid key in batch' } },
          { status: 400 }
        );
      }
    }

    // Verify the user owns all events referenced by the keys
    // Key format: events/{eventId}/... — extract unique event IDs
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
    // the events/<id>/ prefix.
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

    // Create archive with STORE compression (no CPU-heavy deflation — images are already compressed)
    const archive = archiver('zip', { store: true });
    const passthrough = new PassThrough();

    archive.pipe(passthrough);

    // Track used filenames inside the ZIP to avoid collisions
    const usedNames = new Map();

    const getUniqueName = (key) => {
      const eventId = key.split('/')[1];
      const event = eventMap.get(eventId);
      const name = buildPhotoFilename(key, event?.name, event?.date);
      return deduplicateFilename(name, usedNames);
    };

    // Process keys in parallel chunks
    const processChunk = async (chunk) => {
      const settled = await Promise.allSettled(
        chunk.map(async (key) => {
          const command = new GetObjectCommand({ Bucket: S3_BUCKET, Key: key });
          const resp = await s3.send(command);
          // Convert S3 Body to a Node.js Readable stream for archiver.
          // AWS SDK v3 may return a web ReadableStream in Next.js,
          // so we normalise to Node.js Readable which archiver can consume.
          let nodeStream;
          if (resp.Body instanceof Readable) {
            nodeStream = resp.Body;
          } else if (typeof Readable.fromWeb === 'function' && resp.Body?.getReader) {
            nodeStream = Readable.fromWeb(resp.Body);
          } else {
            // Last-resort fallback: buffer the full file
            const bytes = await resp.Body.transformToByteArray();
            nodeStream = Buffer.from(bytes);
          }
          return { key, stream: nodeStream };
        })
      );

      for (const result of settled) {
        if (result.status === 'fulfilled') {
          const { key, stream } = result.value;
          const name = getUniqueName(key);
          archive.append(stream, { name });
        }
        // Skip failed files silently
      }
    };

    // Kick off archive pipeline (async, don't await yet)
    const archivePromise = (async () => {
      for (let i = 0; i < keys.length; i += CONCURRENCY) {
        const chunk = keys.slice(i, i + CONCURRENCY);
        await processChunk(chunk);
      }
      await archive.finalize();
    })();

    // Handle archive errors
    archive.on('error', (err) => {
      console.error('Archive error:', err);
      passthrough.destroy(err);
    });

    archivePromise.catch((err) => {
      console.error('Archive pipeline error:', err);
      passthrough.destroy(err);
    });

    // Convert Node.js PassThrough to a web ReadableStream
    const webStream = new ReadableStream({
      start(controller) {
        passthrough.on('data', (chunk) => controller.enqueue(new Uint8Array(chunk)));
        passthrough.on('end', () => controller.close());
        passthrough.on('error', (err) => controller.error(err));
      },
      cancel() {
        passthrough.destroy();
        archive.abort();
      },
    });

    // Default ZIP name: use the single event's name + date, or a timestamp for multi-event batches
    let defaultZipName;
    if (ownedEvents.length === 1) {
      const ev = ownedEvents[0];
      const safeName = (ev.name || 'photos').trim().replace(/[^a-zA-Z0-9]/g, '_').replace(/_+/g, '_').replace(/^_|_$/g, '');
      const datePart = ev.date ? `_${String(ev.date).slice(0, 10)}` : '';
      defaultZipName = `${safeName}${datePart}`;
    } else {
      defaultZipName = `photos_${new Date().toISOString().slice(0, 10)}`;
    }
    const rawFilename = filename || defaultZipName;
    const downloadFilename = rawFilename.replace(/[^a-zA-Z0-9._-]/g, '_') + '.zip';

    return new Response(webStream, {
      headers: {
        'Content-Type': 'application/zip',
        'Content-Disposition': `attachment; filename="${downloadFilename}"`,
        'Transfer-Encoding': 'chunked',
      },
    });
  } catch (error) {
    console.error('Batch download error:', error);
    return NextResponse.json(
      { error: { message: 'Batch download failed' } },
      { status: 500 }
    );
  }
}

// HEAD endpoint for pre-estimating total size
export async function HEAD(request) {
  try {
    const supabase = await getSupabaseServerClient();
    const user = await requireSession(supabase);
    if (!user) {
      return new Response(null, { status: 401 });
    }

    const { searchParams } = new URL(request.url);
    const keysParam = searchParams.get('keys');
    if (!keysParam) return new Response(null, { status: 400 });

    const keys = keysParam.split(',').filter(Boolean);
    if (keys.length === 0 || keys.length > MAX_KEYS) {
      return new Response(null, { status: 400 });
    }

    // Verify ownership before exposing file size metadata
    const eventIds = [...new Set(keys.map((k) => k.split('/')[1]).filter(Boolean))];
    const { data: ownedEvents, error: ownershipError } = await supabase
      .from('events')
      .select('id, name')
      .in('id', eventIds);

    if (ownershipError || !ownedEvents || ownedEvents.length !== eventIds.length) {
      return new Response(null, { status: 403 });
    }

    const s3 = getS3Client();
    let totalSize = 0;

    // Sample up to 20 files for estimation, then extrapolate
    const sample = keys.length <= 20 ? keys : keys.slice(0, 20);
    const results = await Promise.allSettled(
      sample.map((key) =>
        s3.send(new HeadObjectCommand({ Bucket: S3_BUCKET, Key: key }))
      )
    );

    let measuredCount = 0;
    for (const r of results) {
      if (r.status === 'fulfilled' && r.value.ContentLength) {
        totalSize += r.value.ContentLength;
        measuredCount++;
      }
    }

    // Extrapolate if we only sampled
    if (measuredCount > 0 && keys.length > sample.length) {
      const avgSize = totalSize / measuredCount;
      totalSize = Math.round(avgSize * keys.length);
    }

    return new Response(null, {
      status: 200,
      headers: {
        'X-Estimated-Size': String(totalSize),
        'X-File-Count': String(keys.length),
      },
    });
  } catch {
    return new Response(null, { status: 500 });
  }
}
