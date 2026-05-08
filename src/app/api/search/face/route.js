import { NextResponse } from 'next/server';
import { SearchFacesByImageCommand } from '@aws-sdk/client-rekognition';
import { getRekognitionClient, FACE_COLLECTION_ID } from '@/lib/aws/rekognition';
import { getS3Client } from '@/lib/aws/s3';
import { getCachedSignedUrl } from '@/lib/aws/urlCache';
import { getSupabaseServerClient, requireSession } from '@/lib/supabase/server';
import { checkRateLimits, logRateLimitDenial, getClientIp } from '@/lib/share/publicAccess';

const MAX_FILE_SIZE = 5 * 1024 * 1024; // 5MB — Rekognition limit
const ALLOWED_TYPES = ['image/jpeg', 'image/png'];
const DEFAULT_THRESHOLD = 80;
const MIN_THRESHOLD = 50;
const MAX_FACES_RETURNED = 30;
const MAX_IMAGES = 5;
const MAX_SEARCH_RESULTS = 200;

export async function POST(request) {
  try {
    const supabase = await getSupabaseServerClient();
    const user = await requireSession(supabase);
    if (!user) {
      return NextResponse.json({ error: { message: 'Unauthorized' } }, { status: 401 });
    }

    // Cost protection: cap Rekognition spend per authenticated user.
    const ip = getClientIp(request);
    const rl = await checkRateLimits([
      { key: `face-admin:user:${user.id}`, limit: 30, windowMs: 60_000, label: 'per-user' },
      { key: `face-admin:ip:${ip}`,         limit: 30, windowMs: 60_000, label: 'per-ip' },
    ]);
    if (!rl.ok) {
      logRateLimitDenial('/api/search/face', rl.denied, { ip, token: user.id });
      return NextResponse.json(
        { error: { message: 'Too many requests. Please wait and try again.' } },
        { status: 429, headers: { 'Retry-After': String(Math.ceil(rl.retryAfterMs / 1000)) } }
      );
    }

    const formData = await request.formData();
    const eventId = formData.get('eventId');
    const rawThreshold = parseInt(formData.get('threshold'), 10) || DEFAULT_THRESHOLD;
    const threshold = Math.min(100, Math.max(MIN_THRESHOLD, rawThreshold));

    // Support multi-image: 'photos' (multiple) or legacy 'photo' (single)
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

    // Validate all files
    for (const file of allFiles) {
      if (!(file instanceof Blob)) {
        return NextResponse.json(
          { error: { message: 'Invalid file uploaded' } },
          { status: 400 }
        );
      }
      if (!ALLOWED_TYPES.includes(file.type)) {
        return NextResponse.json(
          { error: { message: 'Only JPEG and PNG images are supported' } },
          { status: 400 }
        );
      }
      if (file.size > MAX_FILE_SIZE) {
        return NextResponse.json(
          { error: { message: 'Each reference photo must be under 5MB' } },
          { status: 400 }
        );
      }
    }

    const rekognition = getRekognitionClient();

    // Run all Rekognition SearchFacesByImage calls in parallel (was sequential — up to 5x speedup)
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
          const result = await rekognition.send(searchCommand);
          return { matches: result.FaceMatches || [], noFace: false };
        } catch (err) {
          if (err.name === 'InvalidParameterException' && err.message?.includes('no faces')) {
            return { matches: [], noFace: true };
          }
          throw err;
        }
      })
    );

    // Merge results: keep best similarity per faceId across all images
    const allMatchedFaceIds = new Map(); // faceId -> best similarity
    let noFaceCount = 0;

    for (const { matches, noFace } of searchResults) {
      if (noFace) { noFaceCount++; continue; }
      for (const match of matches) {
        const faceId = match.Face.FaceId;
        const similarity = match.Similarity;
        const existing = allMatchedFaceIds.get(faceId);
        if (!existing || similarity > existing) {
          allMatchedFaceIds.set(faceId, similarity);
        }
      }
    }

    // If all images had no detectable face
    if (noFaceCount === allFiles.length) {
      return NextResponse.json(
        { error: { message: 'No face detected in any of the uploaded photos. Please upload clear photos with visible faces.' } },
        { status: 400 }
      );
    }

    if (allMatchedFaceIds.size === 0) {
      return NextResponse.json({
        data: {
          matches: [],
          total: 0,
          imagesProcessed: allFiles.length,
          imagesSkipped: noFaceCount,
        },
      });
    }

    // Build the merged matched face IDs list
    const matchedFaceIds = Array.from(allMatchedFaceIds.entries()).map(([faceId, similarity]) => ({
      faceId,
      similarity,
    }));

    // Look up photo_ids from face_mappings (with limit to prevent unbounded results)
    const faceIdList = matchedFaceIds.map((m) => m.faceId);
    let query = supabase
      .from('face_mappings')
      .select('face_id, photo_id, confidence, bbox, photos!inner(id, event_id, s3_key, thumbnail_url, display_url, processing_status, face_count, created_at)')
      .in('face_id', faceIdList)
      .limit(MAX_SEARCH_RESULTS * 3); // allow for multiple faces per photo, deduplicated below

    // Filter by event if specified
    if (eventId) {
      query = query.eq('photos.event_id', eventId);
    }

    const { data: mappings, error: dbError } = await query;
    if (dbError) throw dbError;

    // Build a similarity lookup
    const similarityMap = new Map(matchedFaceIds.map((m) => [m.faceId, m.similarity]));

    // Deduplicate photos (a photo may have multiple matching faces)
    const photoMap = new Map();
    for (const mapping of mappings || []) {
      const photo = mapping.photos;
      const similarity = similarityMap.get(mapping.face_id) || 0;

      if (!photoMap.has(photo.id)) {
        photoMap.set(photo.id, {
          ...photo,
          bestSimilarity: similarity,
          matchedFaces: [{ faceId: mapping.face_id, similarity, bbox: mapping.bbox }],
        });
      } else {
        const existing = photoMap.get(photo.id);
        existing.matchedFaces.push({ faceId: mapping.face_id, similarity, bbox: mapping.bbox });
        if (similarity > existing.bestSimilarity) {
          existing.bestSimilarity = similarity;
        }
      }
    }

    // Sort by best similarity (highest first) and cap results
    const allMatchedPhotos = Array.from(photoMap.values())
      .sort((a, b) => b.bestSimilarity - a.bestSimilarity);
    const matchedPhotos = allMatchedPhotos.slice(0, MAX_SEARCH_RESULTS);

    // Presigned URL signing is shared across routes via lib/aws/urlCache.
    // The cache is per-Lambda-instance and rotates every 30 minutes.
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
    console.error('Face search error:', error);
    return NextResponse.json(
      { error: { message: 'Face search failed. Please try again.' } },
      { status: 500 }
    );
  }
}
