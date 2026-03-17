# Upload & Face Indexing Speed Optimization

> Reference document for improving photo upload and Rekognition indexing performance.
> Last updated: March 17, 2026

---

## Deployed Architecture (S3 -> SQS -> Lambda)

**Status: IMPLEMENTED** -- See `aws/` directory for CloudFormation template and Lambda code.

```
Browser                     Next.js API                  AWS Pipeline
───────                     ───────────                  ────────────
1. Select files
2. POST /presign ──────────► Generate presigned URLs ───► S3
3. PUT to S3 (×10 conc.) ──────────────────────────────► S3 ✅ fast
4. POST /complete ─────────► Bulk insert rows as         │
                              'pending' (1 query)         │
                             Return immediately (<1s) ◄── │
                                                          ▼
                                                    S3 ObjectCreated
                                                    (prefix: events/)
                                                          │
                                                          ▼
                                                    SQS Queue (buffer)
                                                          │
                                                          ▼
                                                    Lambda (×25 conc.)
                                                    ├─ IndexFaces
                                                    ├─ Insert face_mappings
                                                    └─ Update status → 'done'
                                                          │
                                                          ▼
5. Supabase Realtime ◄──── photos table updates
   Live progress in UI
```

### Current Settings

| Setting | Value |
|---|---|
| S3 upload concurrency | 10 (browser workers) |
| Lambda reserved concurrency | 25 (matches Rekognition TPS quota) |
| SQS batch size | 5 messages per Lambda invocation |
| SQS visibility timeout | 360s (6x Lambda timeout) |
| DLQ max receive count | 3 retries before dead-lettering |
| Partial batch failure | Enabled (only failed messages retry) |
| DB operations per photo | 3 (but batched per Lambda invocation) |
| Processing model | Fully async -- user sees instant results |
| Frontend progress | Supabase Realtime (postgres_changes) |

---

## Previous Architecture (Replaced)

```
Browser                    Next.js API                  AWS / Supabase
───────                    ───────────                  ──────────────
1. Select files
2. POST /presign ────────► Generate presigned URLs ───► S3
3. PUT to S3 (×10 conc.) ─────────────────────────────► S3 ✅ fast
4. POST /complete ───────► For each photo:
                             ├─ Insert photo row ──────► Supabase
                             ├─ IndexFaces ────────────► Rekognition  ← SLOW
                             ├─ Insert face_mappings ──► Supabase
                             └─ Update photo status ───► Supabase
                           Return summary ◄────────────
5. Show results
```

### Previous Settings

| Setting | Value |
|---|---|
| S3 upload concurrency | 10 (browser workers) |
| Rekognition batch size | 5 (`REKOGNITION_BATCH_SIZE`) |
| Rekognition parallelism | 5 concurrent per batch (via `Promise.allSettled`) |
| DB operations per photo | 3 (insert + face_mappings insert + status update) |
| Processing model | Synchronous — single HTTP request blocks until all done |

### Measured Performance (79 photos)

| Phase | Speed |
|---|---|
| S3 upload | Fast (presigned URLs, 10 concurrent) |
| Face indexing | **Very slow** — entire batch blocks the HTTP response |

### Projected Performance at Scale

| Photo Count | Estimated Indexing Time (current) | Acceptable? |
|---|---|---|
| 79 | Several minutes | Barely |
| 1,000 | ~15–25 min | No |
| 10,000 | ~2.5–4 hours | Unacceptable |
| 20,000 | ~5–8 hours | Unacceptable |

---

## Bottleneck Analysis

### 1. Rekognition `IndexFaces` Latency

Each `IndexFaces` call takes **0.5–2 seconds** depending on image size, face count, and network round-trip. This is the dominant cost.

### 2. Synchronous Single-Request Model

The `/api/upload/complete` route processes **every photo inside one HTTP request**. The browser waits, showing a spinner, until all photos are indexed. For large batches this will:
- Hit **Vercel/serverless function timeout** (default 10–60s depending on plan)
- Hit **browser request timeout**
- Block the user from doing anything else

### 3. AWS Rekognition Rate Limits

| API | Default TPS (transactions per second) |
|---|---|
| `IndexFaces` | **5 TPS** (can request increase to 50+) |
| `SearchFacesByImage` | 5 TPS |

Even with perfect parallelism, the default 5 TPS limit means **5 photos/second max = 300 photos/minute = 18,000 photos/hour**. For 20K photos at 5 TPS that's a hard minimum of ~67 minutes.

### 4. Database Round-Trips

Each photo currently triggers **3 separate Supabase operations** (insert, face_mappings insert, status update). For 20K photos that's 60K DB calls.

### 5. No Retry or Error Recovery

If the request fails midway through 20K photos (network blip, timeout, OOM), all progress is lost and must be restarted.

---

## Optimization Strategies

### Strategy 1: Decouple Upload from Indexing (Highest Impact)

**Problem:** The browser blocks on indexing. The user sees a spinner for minutes/hours.

**Solution:** Split into two phases — upload returns immediately, indexing happens in the background.

#### How It Works

```
Browser                     Next.js API                    Background Worker
───────                     ───────────                    ─────────────────
1. Upload to S3 ✅
2. POST /complete ──────► Insert photo rows as 'pending'
                          Return immediately ◄────────
3. UI shows "Processing"                               ──► Pick up pending photos
   with live progress                                      IndexFaces per photo
   (polling or SSE)                                        Update status to 'done'
                                                           Update face_mappings
4. Gallery shows photos
   with status badges
```

#### Implementation Options

| Option | Complexity | Best For |
|---|---|---|
| **A. Polling endpoint** | Low | MVP, simplest to build |
| **B. Supabase Realtime** | Medium | Live updates via WebSocket |
| **C. Dedicated worker (cron/queue)** | High | Production-grade scalability |

#### Option A: Polling (Recommended First Step)

1. `/api/upload/complete` inserts all photo rows with `processing_status: 'pending'` and returns immediately
2. A new `/api/upload/process` endpoint (or cron job) picks up pending photos and indexes them
3. The upload page polls `/api/photos?eventId=xxx&status=pending` every 5 seconds to show progress
4. When no more `pending` photos remain, processing is complete

```javascript
// POST /api/upload/complete — returns in <1 second
export async function POST(request) {
  const { eventId, files } = await request.json();

  // Bulk insert all photos as 'pending' in one query
  const rows = files.map(f => ({
    event_id: eventId,
    s3_key: f.s3Key,
    processing_status: 'pending',
    face_count: 0,
  }));

  const { data, error } = await supabase.from('photos').insert(rows).select();
  if (error) throw error;

  // Update event photo_count
  await supabase.rpc('increment_photo_count', { eid: eventId, amount: rows.length });

  // Trigger background processing (fire-and-forget)
  fetch(`${BASE_URL}/api/upload/process`, {
    method: 'POST',
    body: JSON.stringify({ eventId }),
    headers: { 'Content-Type': 'application/json' },
  }).catch(() => {}); // fire-and-forget

  return NextResponse.json({
    inserted: data.length,
    message: 'Photos queued for processing',
  });
}
```

```javascript
// POST /api/upload/process — runs in the background
export async function POST(request) {
  const { eventId } = await request.json();

  const { data: pendingPhotos } = await supabase
    .from('photos')
    .select('*')
    .eq('event_id', eventId)
    .eq('processing_status', 'pending')
    .limit(200); // process in chunks

  // Index faces with controlled concurrency
  await processWithConcurrency(pendingPhotos, 5, async (photo) => {
    try {
      const faces = await indexFacesForPhoto(rekognition, photo.s3_key);
      // batch update...
    } catch {
      // mark failed...
    }
  });
}
```

#### Option B: Supabase Realtime (Enhanced UX)

Subscribe to photo status changes on the client:

```javascript
useEffect(() => {
  const channel = supabase
    .channel('photo-updates')
    .on('postgres_changes', {
      event: 'UPDATE',
      schema: 'public',
      table: 'photos',
      filter: `event_id=eq.${eventId}`,
    }, (payload) => {
      // Update local photo state when processing_status changes
      updatePhotoStatus(payload.new.id, payload.new.processing_status);
    })
    .subscribe();

  return () => supabase.removeChannel(channel);
}, [eventId]);
```

This gives the user instant feedback as each photo completes indexing, without polling.

---

### Strategy 2: Increase Rekognition Parallelism

**Problem:** Current `REKOGNITION_BATCH_SIZE = 5` with sequential batches is slow.

**Solution:** Increase concurrency while respecting AWS rate limits.

#### Request a TPS Increase

1. Go to **AWS Service Quotas** → Amazon Rekognition
2. Request increase for `IndexFaces` from 5 to **25–50 TPS**
3. This alone gives a 5–10x speedup

#### Use a Concurrency Pool

Replace the sequential batch loop with a proper concurrency pool:

```javascript
async function processWithConcurrency(items, concurrency, handler) {
  let index = 0;
  const results = [];

  async function worker() {
    while (index < items.length) {
      const i = index++;
      results[i] = await handler(items[i]).catch(err => ({ error: err }));
    }
  }

  await Promise.all(Array.from({ length: concurrency }, worker));
  return results;
}

// Usage: process 25 photos concurrently (matching TPS limit)
await processWithConcurrency(pendingPhotos, 25, async (photo) => {
  const faces = await indexFacesForPhoto(rekognition, photo.s3_key);
  // ...
});
```

#### Add Rate Limiting with Token Bucket

To stay under AWS limits without hard failures:

```javascript
class RateLimiter {
  constructor(tokensPerSecond) {
    this.tps = tokensPerSecond;
    this.tokens = tokensPerSecond;
    this.lastRefill = Date.now();
  }

  async acquire() {
    while (this.tokens < 1) {
      const elapsed = Date.now() - this.lastRefill;
      this.tokens = Math.min(this.tps, this.tokens + (elapsed / 1000) * this.tps);
      this.lastRefill = Date.now();
      if (this.tokens < 1) await new Promise(r => setTimeout(r, 50));
    }
    this.tokens--;
  }
}

const limiter = new RateLimiter(25); // 25 TPS
await processWithConcurrency(photos, 25, async (photo) => {
  await limiter.acquire();
  return indexFacesForPhoto(rekognition, photo.s3_key);
});
```

#### Estimated Improvement

| TPS | 1,000 photos | 10,000 photos | 20,000 photos |
|---|---|---|---|
| 5 (current default) | ~3.3 min | ~33 min | ~67 min |
| 25 (requested) | ~40 sec | ~6.7 min | ~13.3 min |
| 50 (requested) | ~20 sec | ~3.3 min | ~6.7 min |

---

### Strategy 3: Batch Database Operations

**Problem:** 3 DB calls per photo = 60K calls for 20K photos.

**Solution:** Batch inserts and updates.

#### Bulk Insert Photos

Instead of inserting one photo at a time, insert all at once:

```javascript
// Before (current): 1 insert per photo inside the processing loop
const { data: photo } = await supabase.from('photos').insert({...}).select().single();

// After: bulk insert all photos upfront
const rows = files.map(f => ({
  event_id: eventId,
  s3_key: f.s3Key,
  processing_status: 'pending',
  face_count: 0,
}));
const { data: photos } = await supabase.from('photos').insert(rows).select();
```

#### Batch Face Mappings Insert

Collect all face mappings and insert in chunks of 500:

```javascript
const BATCH_SIZE = 500;
const allMappings = []; // collect during processing

// After all indexing is done, insert in batches
for (let i = 0; i < allMappings.length; i += BATCH_SIZE) {
  await supabase.from('face_mappings').insert(allMappings.slice(i, i + BATCH_SIZE));
}
```

#### Batch Status Updates

Use a single update per batch instead of per photo:

```javascript
// Update all successful photos at once
const successIds = successfulPhotos.map(p => p.id);
await supabase
  .from('photos')
  .update({ processing_status: 'done' })
  .in('id', successIds);
```

#### Estimated DB Improvement

| Metric | Before | After |
|---|---|---|
| DB calls for 1,000 photos | ~3,000 | ~10–20 |
| DB calls for 20,000 photos | ~60,000 | ~50–100 |

---

### Strategy 4: Chunked Processing with Resume

**Problem:** If processing fails at photo 5,000 of 20,000, everything must restart.

**Solution:** Process in chunks and track progress in the database.

```javascript
// Process 200 photos at a time
async function processNextChunk(eventId) {
  const { data: pending } = await supabase
    .from('photos')
    .select('*')
    .eq('event_id', eventId)
    .eq('processing_status', 'pending')
    .order('created_at', { ascending: true })
    .limit(200);

  if (pending.length === 0) return false; // all done

  await processWithConcurrency(pending, 25, indexSinglePhoto);

  return true; // more to process
}

// Keep processing until done
async function processAllPhotos(eventId) {
  let hasMore = true;
  while (hasMore) {
    hasMore = await processNextChunk(eventId);
  }
}
```

If the process crashes at any point, simply re-calling `processAllPhotos` picks up where it left off because it only selects `pending` photos.

---

### Strategy 5: Skip Unnecessary Indexing

**Problem:** Not every photo contains a face. Indexing faceless photos wastes time and money.

**Solution:** Pre-filter with a cheaper Rekognition call.

#### Use `DetectFaces` First

`DetectFaces` is faster and cheaper than `IndexFaces`. Use it to check if a photo has faces before indexing:

```javascript
import { DetectFacesCommand } from '@aws-sdk/client-rekognition';

async function hasFaces(rekognition, s3Key) {
  const result = await rekognition.send(new DetectFacesCommand({
    Image: { S3Object: { Bucket: S3_BUCKET, Name: s3Key } },
    Attributes: ['DEFAULT'],
  }));
  return result.FaceDetails.length > 0;
}

// Only index photos that actually have faces
if (await hasFaces(rekognition, photo.s3_key)) {
  const faces = await indexFacesForPhoto(rekognition, photo.s3_key);
  // ...
} else {
  // Mark as done with 0 faces — no indexing needed
  await supabase.from('photos').update({
    processing_status: 'done',
    face_count: 0,
  }).eq('id', photo.id);
}
```

> **Trade-off:** This adds one extra API call per photo, but saves the more expensive `IndexFaces` call for photos without faces. For marathon events where many photos are landscapes/crowds-from-far-away, this can save 20–40% of indexing time and cost.

> **Verdict:** Only use this if a significant portion of your photos don't contain close-up faces. For marathon runner photos that almost always have faces, skip this optimization.

---

### Strategy 6: Image Preprocessing (Optional, Advanced)

**Problem:** Large high-res photos (10+ MB each) take longer for Rekognition to process.

**Solution:** Generate smaller versions for face indexing.

#### Resize Before Indexing

Rekognition doesn't need full-resolution images for face detection. A 1024px-wide version is sufficient:

```javascript
import sharp from 'sharp'; // already installed in your project

async function createIndexingCopy(s3Key) {
  // Download original
  const original = await s3.send(new GetObjectCommand({ Bucket, Key: s3Key }));
  const buffer = await streamToBuffer(original.Body);

  // Resize to 1024px wide
  const resized = await sharp(buffer)
    .resize(1024, null, { withoutEnlargement: true })
    .jpeg({ quality: 80 })
    .toBuffer();

  // Upload resized copy
  const indexKey = s3Key.replace('events/', 'index/');
  await s3.send(new PutObjectCommand({
    Bucket, Key: indexKey, Body: resized, ContentType: 'image/jpeg'
  }));

  return indexKey;
}
```

> **Trade-off:** Extra S3 operations and processing time per photo, but Rekognition processes the smaller image ~2–3x faster. Most beneficial for very large images (>5MB). Can delete the resized copies after indexing.

---

## Implementation Priority

| Priority | Strategy | Effort | Impact | Do When? |
|---|---|---|---|---|
| **P0** | Decouple upload from indexing (Strategy 1A) | Medium | **Massive** — unblocks UI instantly | **Tomorrow** |
| **P0** | Batch DB operations (Strategy 3) | Low | **High** — eliminates 99% of DB calls | **Tomorrow** |
| **P1** | Increase Rekognition TPS (Strategy 2 — quota request) | Low | **High** — 5–10x throughput | **Tomorrow** (file the request) |
| **P1** | Concurrency pool with rate limiter (Strategy 2) | Low | **High** — uses all available TPS | **Tomorrow** |
| **P1** | Chunked processing with resume (Strategy 4) | Low | **Medium** — crash recovery | **Tomorrow** |
| **P2** | Supabase Realtime for live progress (Strategy 1B) | Medium | **Medium** — better UX | After P0/P1 work |
| **P3** | Pre-filter with DetectFaces (Strategy 5) | Low | **Low–Medium** — depends on photo mix | If cost is a concern |
| **P3** | Image preprocessing (Strategy 6) | Medium | **Low–Medium** — depends on image sizes | If images are very large |

---

## Target Architecture (After Optimization)

```
Browser                     Next.js API                    Background Process
───────                     ───────────                    ──────────────────
1. Upload to S3 (10 conc.)
2. POST /complete ──────► Bulk insert photos as 'pending'
                          Fire-and-forget process trigger
                          Return immediately (<1s) ◄──────
3. UI shows gallery with                              ──► Pick up 200 pending photos
   'Processing' badges                                     Concurrency pool (25 TPS)
   Live progress via                                       IndexFaces per photo
   polling or Realtime                                     Batch DB updates
                                                           Repeat until no pending
4. Badges flip to 'Done'
   as each chunk completes
```

### Target Performance

| Photo Count | S3 Upload | Face Indexing (25 TPS) | Total Wall Time (User Sees) |
|---|---|---|---|
| 100 | ~30s | ~4s (background) | **~30s** (upload only) |
| 1,000 | ~3 min | ~40s (background) | **~3 min** (upload only) |
| 10,000 | ~20 min | ~7 min (background) | **~20 min** (upload only) |
| 20,000 | ~35 min | ~13 min (background) | **~35 min** (upload only) |

The key insight: **the user only waits for the S3 upload**. Face indexing happens silently in the background. The gallery is immediately usable with "Processing" badges that flip to "Done" as indexing completes.

---

## Quick Reference: AWS Rekognition Quotas

To request a TPS increase:

1. AWS Console → **Service Quotas** → **Amazon Rekognition**
2. Find `IndexFaces` → **Request quota increase**
3. Request **25–50 TPS** with justification: "Batch processing marathon event photos, 10K–20K images per event"
4. Typical approval: 1–3 business days

---

## Files Changed (Implemented)

| File | Changes |
|---|---|
| `aws/template.yaml` | **New** — CloudFormation/SAM template (SQS, DLQ, Lambda, IAM, queue policy) |
| `aws/lambda/index.mjs` | **New** — Lambda worker: parse S3 event, IndexFaces, update Supabase, partial batch failures |
| `aws/lambda/package.json` | **New** — Lambda dependencies (@supabase/supabase-js) |
| `aws/README.md` | **New** — Deployment and operations guide |
| `supabase/migrations/003_realtime_and_status.sql` | **New** — Widen processing_status constraint, enable Realtime on photos |
| `src/app/api/upload/complete/route.js` | Stripped all Rekognition logic, bulk insert rows as 'pending', return immediately |
| `src/services/uploadService.js` | Updated `markUploadComplete` contract (returns insert count) |
| `src/app/(dashboard)/upload/page.jsx` | Supabase Realtime subscription for live processing progress with counters |
| `src/app/(dashboard)/events/[eventId]/page.jsx` | Supabase Realtime subscription for live badge updates on photos |
