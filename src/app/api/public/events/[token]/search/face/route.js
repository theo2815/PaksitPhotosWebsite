import { NextResponse } from 'next/server';
import { SearchFacesByImageCommand } from '@aws-sdk/client-rekognition';
import { getRekognitionClient, FACE_COLLECTION_ID } from '@/lib/aws/rekognition';
import { getS3Client } from '@/lib/aws/s3';
import { getCachedSignedUrl } from '@/lib/aws/urlCache';
import { resolveShareEvent, checkRateLimits, logRateLimitDenial, getClientIp } from '@/lib/share/publicAccess';

const MAX_FILE_SIZE = 5 * 1024 * 1024;
const ALLOWED_TYPES = ['image/jpeg', 'image/png'];
const DEFAULT_THRESHOLD = 80;
const MAX_FACES_RETURNED = 100;
const MAX_IMAGES = 5;
const MAX_SEARCH_RESULTS = 200;

export async function POST(request, { params }) {
  try {
    const { token } = await params;
    const result = await resolveShareEvent(token);
    if (result.error) return result.error;

    const { event, supabase } = result;

    // Per-IP throttle + per-token global cap. The per-token cap is the cost-killer:
    // even an attacker rotating IPs can't drive Rekognition spend past the hourly limit.
    const ip = getClientIp(request);
    const rl = await checkRateLimits([
      { key: `face:${token}:${ip}`, limit: 10,  windowMs: 60_000,       label: 'per-ip' },
      { key: `face:${token}`,        limit: 200, windowMs: 60 * 60_000, label: 'per-token' },
    ]);
    if (!rl.ok) {
      logRateLimitDenial('/search/face', rl.denied, { ip, token });
      return NextResponse.json(
        { error: { message: 'Too many requests. Please wait a moment and try again.' } },
        { status: 429, headers: { 'Retry-After': String(Math.ceil(rl.retryAfterMs / 1000)) } }
      );
    }

    const formData = await request.formData();
    const threshold = Math.min(100, Math.max(0, parseInt(formData.get('threshold'), 10) || DEFAULT_THRESHOLD));

    const files = formData.getAll('photos');
    const legacyFile = formData.get('photo');
    const allFiles = files.length > 0 ? files : legacyFile ? [legacyFile] : [];

    if (allFiles.length === 0) {
      return NextResponse.json(
        { error: { message: 'At least one reference photo is required' } },
        { status: 400 }
      );
    }
    if (allFiles.length > MAX_IMAGES) {
      return NextResponse.json(
        { error: { message: `Maximum ${MAX_IMAGES} reference images allowed` } },
        { status: 400 }
      );
    }
    for (const file of allFiles) {
      if (!(file instanceof Blob)) {
        return NextResponse.json({ error: { message: 'Invalid file uploaded' } }, { status: 400 });
      }
      if (!ALLOWED_TYPES.includes(file.type)) {
        return NextResponse.json({ error: { message: 'Only JPEG and PNG images are supported' } }, { status: 400 });
      }
      if (file.size > MAX_FILE_SIZE) {
        return NextResponse.json({ error: { message: 'Each reference photo must be under 5MB' } }, { status: 400 });
      }
    }

    const rekognition = getRekognitionClient();

    const searchResults = await Promise.all(
      allFiles.map(async (file) => {
        const bytes = await file.arrayBuffer();
        const imageBytes = new Uint8Array(bytes);
        const searchCommand = new SearchFacesByImageCommand({
          CollectionId: FACE_COLLECTION_ID,
          Image: { Bytes: imageBytes },
          FaceMatchThreshold: threshold,
          MaxFaces: MAX_FACES_RETURNED,
        });
        try {
          const r = await rekognition.send(searchCommand);
          return { matches: r.FaceMatches || [], noFace: false };
        } catch (err) {
          if (err.name === 'InvalidParameterException' && err.message?.includes('no faces')) {
            return { matches: [], noFace: true };
          }
          throw err;
        }
      })
    );

    const allMatchedFaceIds = new Map();
    let noFaceCount = 0;
    for (const { matches, noFace } of searchResults) {
      if (noFace) { noFaceCount++; continue; }
      for (const m of matches) {
        const faceId = m.Face.FaceId;
        const sim = m.Similarity;
        const existing = allMatchedFaceIds.get(faceId);
        if (!existing || sim > existing) allMatchedFaceIds.set(faceId, sim);
      }
    }

    if (noFaceCount === allFiles.length) {
      return NextResponse.json(
        { error: { message: 'No face detected in any of the uploaded photos. Please upload clear photos with visible faces.' } },
        { status: 400 }
      );
    }

    if (allMatchedFaceIds.size === 0) {
      return NextResponse.json({
        data: { matches: [], total: 0, imagesProcessed: allFiles.length, imagesSkipped: noFaceCount },
      });
    }

    const matchedFaceIds = Array.from(allMatchedFaceIds.entries()).map(([faceId, similarity]) => ({ faceId, similarity }));
    const faceIdList = matchedFaceIds.map((m) => m.faceId);

    // Scope strictly to this event — the URL token is the only authority.
    const { data: mappings, error: dbError } = await supabase
      .from('face_mappings')
      .select('face_id, photo_id, confidence, bbox, photos!inner(id, event_id, s3_key, thumbnail_url, display_url, processing_status, face_count, created_at)')
      .in('face_id', faceIdList)
      .eq('photos.event_id', event.id)
      .limit(MAX_SEARCH_RESULTS * 3);

    if (dbError) throw dbError;

    const similarityMap = new Map(matchedFaceIds.map((m) => [m.faceId, m.similarity]));

    const photoMap = new Map();
    for (const mapping of mappings || []) {
      const photo = mapping.photos;
      const sim = similarityMap.get(mapping.face_id) || 0;
      if (!photoMap.has(photo.id)) {
        photoMap.set(photo.id, {
          ...photo,
          bestSimilarity: sim,
          matchedFaces: [{ faceId: mapping.face_id, similarity: sim, bbox: mapping.bbox }],
        });
      } else {
        const existing = photoMap.get(photo.id);
        existing.matchedFaces.push({ faceId: mapping.face_id, similarity: sim, bbox: mapping.bbox });
        if (sim > existing.bestSimilarity) existing.bestSimilarity = sim;
      }
    }

    const allMatched = Array.from(photoMap.values()).sort((a, b) => b.bestSimilarity - a.bestSimilarity);
    const matchedPhotos = allMatched.slice(0, MAX_SEARCH_RESULTS);

    // Presigned URL signing is shared across routes via lib/aws/urlCache.
    const s3 = getS3Client();

    const photosWithUrls = await Promise.all(
      matchedPhotos.map(async (photo) => {
        const hasThumb = !!photo.thumbnail_url;
        const hasDisplay = !!photo.display_url;
        const [url, thumbnailUrl, displayUrl] = await Promise.all([
          getCachedSignedUrl(s3, photo.s3_key),
          hasThumb ? getCachedSignedUrl(s3, photo.thumbnail_url) : Promise.resolve(null),
          hasDisplay ? getCachedSignedUrl(s3, photo.display_url) : Promise.resolve(null),
        ]);
        return {
          id: photo.id,
          event_id: photo.event_id,
          s3_key: photo.s3_key,
          thumbnail_url: photo.thumbnail_url,
          display_url: photo.display_url,
          face_count: photo.face_count,
          created_at: photo.created_at,
          url,
          thumbnailUrl,
          displayUrl,
          similarity: Math.round(photo.bestSimilarity * 100) / 100,
          matchedFaces: photo.matchedFaces,
        };
      })
    );

    return NextResponse.json({
      data: {
        matches: photosWithUrls,
        total: photosWithUrls.length,
        imagesProcessed: allFiles.length,
        imagesSkipped: noFaceCount,
      },
    });
  } catch (error) {
    console.error('Public face search error:', error);
    return NextResponse.json(
      { error: { message: 'Face search failed. Please try again.' } },
      { status: 500 }
    );
  }
}
