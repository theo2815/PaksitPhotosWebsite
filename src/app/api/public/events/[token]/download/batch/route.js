import { NextResponse } from 'next/server';
import { GetObjectCommand } from '@aws-sdk/client-s3';
import { getS3Client, S3_BUCKET } from '@/lib/aws/s3';
import archiver from 'archiver';
import { PassThrough, Readable } from 'stream';
import { resolveShareEvent, checkRateLimits, logRateLimitDenial, getClientIp } from '@/lib/share/publicAccess';
import { buildPhotoFilename, deduplicateFilename } from '@/lib/utils/filenameUtils';

const MAX_KEYS = 500;
const CONCURRENCY = 10;

export async function POST(request, { params }) {
  try {
    const { token } = await params;
    const ip = getClientIp(request);

    // Per-IP throttle (5/min) + per-token global cap (50/h) — batch is the most
    // expensive endpoint (S3 egress + Vercel function time), so cap aggressively.
    const rl = await checkRateLimits([
      { key: `batch:${token}:${ip}`, limit: 5,  windowMs: 60_000,       label: 'per-ip' },
      { key: `batch:${token}`,        limit: 50, windowMs: 60 * 60_000, label: 'per-token' },
    ]);
    if (!rl.ok) {
      logRateLimitDenial('/download/batch', rl.denied, { ip, token });
      return NextResponse.json(
        { error: { message: 'Too many download requests. Please wait and try again.' } },
        { status: 429, headers: { 'Retry-After': String(Math.ceil(rl.retryAfterMs / 1000)) } }
      );
    }

    const result = await resolveShareEvent(token);
    if (result.error) return result.error;
    const { event, supabase } = result;

    const body = await request.json();
    const { keys, filename } = body;

    if (!Array.isArray(keys) || keys.length === 0) {
      return NextResponse.json({ error: { message: 'keys array is required' } }, { status: 400 });
    }
    if (keys.length > MAX_KEYS) {
      return NextResponse.json({ error: { message: `Maximum ${MAX_KEYS} files per batch` } }, { status: 400 });
    }

    const expectedPrefix = `events/${event.id}/`;
    for (const key of keys) {
      if (typeof key !== 'string' || !key.startsWith(expectedPrefix) || key.includes('..')) {
        return NextResponse.json({ error: { message: 'Invalid key in batch' } }, { status: 400 });
      }
    }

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

    const archive = archiver('zip', { store: true });
    const passthrough = new PassThrough();
    archive.pipe(passthrough);

    const usedNames = new Map();
    const getUniqueName = (key) => {
      const name = buildPhotoFilename(key, event.name, event.date);
      return deduplicateFilename(name, usedNames);
    };

    const processChunk = async (chunk) => {
      const settled = await Promise.allSettled(
        chunk.map(async (key) => {
          const command = new GetObjectCommand({ Bucket: S3_BUCKET, Key: key });
          const resp = await s3.send(command);
          let nodeStream;
          if (resp.Body instanceof Readable) {
            nodeStream = resp.Body;
          } else if (typeof Readable.fromWeb === 'function' && resp.Body?.getReader) {
            nodeStream = Readable.fromWeb(resp.Body);
          } else {
            const bytes = await resp.Body.transformToByteArray();
            nodeStream = Buffer.from(bytes);
          }
          return { key, stream: nodeStream };
        })
      );

      for (const r of settled) {
        if (r.status === 'fulfilled') {
          const { key, stream } = r.value;
          archive.append(stream, { name: getUniqueName(key) });
        }
      }
    };

    const archivePromise = (async () => {
      for (let i = 0; i < keys.length; i += CONCURRENCY) {
        const chunk = keys.slice(i, i + CONCURRENCY);
        await processChunk(chunk);
      }
      await archive.finalize();
    })();

    archive.on('error', (err) => {
      console.error('Archive error:', err);
      passthrough.destroy(err);
    });
    archivePromise.catch((err) => {
      console.error('Archive pipeline error:', err);
      passthrough.destroy(err);
    });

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

    const safeName = (event.name || 'photos').trim().replace(/[^a-zA-Z0-9]/g, '_').replace(/_+/g, '_').replace(/^_|_$/g, '');
    const datePart = event.date ? `_${String(event.date).slice(0, 10)}` : '';
    const defaultZipName = `${safeName}${datePart}`;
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
    console.error('Public batch download error:', error);
    return NextResponse.json(
      { error: { message: 'Batch download failed' } },
      { status: 500 }
    );
  }
}
