# PaksitPhotos — Project Plan

> Internal admin tool for marathon event photo management with AI-powered face search.

---

## 1. Project Overview

**PaksitPhotos** is a private web application for a marathon photography business. The client uploads event photos in bulk, then uses AI face search to quickly find all photos of a specific person — eliminating the need to manually hunt through thousands of files locally.

### How It Works

1. **Client logs in** to the dashboard
2. **Creates an event** (e.g., "Manila Marathon 2026")
3. **Uploads 10,000–20,000 photos** from the event → stored in AWS S3
4. **AI processes each photo** → AWS Rekognition detects and indexes all faces
5. **Client uploads a reference photo** of a specific person (e.g., from a client request)
6. **App returns all matching photos** of that person across the event
7. **Client downloads the matches** and edits them locally

### Users

- **1–2 users only** (client + developer) — password-protected login
- **No public-facing pages** — this is an internal admin tool
- **No participant accounts** — runners/athletes never interact with this app

---

## 2. Goals & Objectives

| Goal | Success Metric |
|---|---|
| Upload 20K photos per event | Upload completes within 30 minutes |
| Find a specific person across 20K photos | Results returned in < 3 seconds |
| Simple enough for non-technical client | Client can operate without developer help |
| Low operational cost | < $100/month baseline + ~$25/event for AI |

---

## 3. Core Features

| Feature | Priority |
|---|---|
| Login (password-protected) | 🔴 Must have |
| Create / manage events | 🔴 Must have |
| Bulk photo upload to S3 | 🔴 Must have |
| AI face indexing (Rekognition) | 🔴 Must have |
| Face search (upload reference photo → find matches) | 🔴 Must have |
| Download matching photos | 🔴 Must have |
| Upload processing status | 🟡 Should have |
| Event photo count / stats | 🟡 Should have |
| Batch download (ZIP) | ✅ Implemented |

> **Note:** The database schema below reflects the initial migration (001). Later migrations (002–009) added columns like `display_url` on photos, cover photo support, file hashing, performance indexes, and RLS policy refinements. See `supabase/migrations/` for the full current schema.

---

## 4. Technical Architecture

```
┌──────────────────────────────────────┐
│         Next.js App (Vercel)         │
│     (Dashboard + API Routes)         │
│                                      │
│  ┌──────────┐    ┌───────────────┐   │
│  │ Dashboard │    │  API Routes   │   │
│  │  Pages    │    │ (Backend)     │   │
│  └─────┬────┘    └───────┬───────┘   │
│        │                 │           │
│  ┌─────┴─────────────────┴────────┐  │
│  │        Services Layer          │  │
│  └──────┬──────────┬──────────┬───┘  │
└─────────┼──────────┼──────────┼──────┘
          │          │          │
    ┌─────┴───┐ ┌───┴────┐ ┌──┴────────┐
    │Supabase │ │ AWS S3 │ │   AWS     │
    │(DB+Auth)│ │(Photos)│ │Rekognition│
    └─────────┘ └────────┘ └───────────┘
```

| Layer | Tech |
|---|---|
| Frontend + Backend | Next.js 16 (App Router + API Routes) |
| Database + Auth | Supabase |
| Photo Storage | AWS S3 |
| Face AI | AWS Rekognition |
| Deployment | Vercel |

---

## 5. Development Phases

---

### Phase 0: Setup & Foundation (Week 1) ✅ COMPLETE

> Configure all external services and verify connections.

| Task | Details |
|---|---|
| Initialize Next.js | Install dependencies, verify dev server |
| Create Supabase project | Set up database + auth |
| Create database tables | Run schema SQL (see below) |
| Create AWS resources | S3 bucket + Rekognition face collection |
| Configure env variables | Fill `.env.local` with all keys |
| Test connections | Verify Supabase, S3, and Rekognition work |

#### Database Schema

```sql
CREATE TABLE events (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  name TEXT NOT NULL,
  date DATE NOT NULL,
  location TEXT,
  photo_count INT DEFAULT 0,
  status TEXT DEFAULT 'draft',
  created_at TIMESTAMPTZ DEFAULT now()
);

CREATE TABLE photos (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  event_id UUID REFERENCES events(id) ON DELETE CASCADE,
  s3_key TEXT NOT NULL,
  thumbnail_url TEXT,
  processing_status TEXT DEFAULT 'pending',
  face_count INT DEFAULT 0,
  created_at TIMESTAMPTZ DEFAULT now()
);

CREATE TABLE face_mappings (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  photo_id UUID REFERENCES photos(id) ON DELETE CASCADE,
  face_id TEXT NOT NULL,
  confidence FLOAT,
  bbox JSONB
);

CREATE INDEX idx_face_id ON face_mappings(face_id);
CREATE INDEX idx_photo_event ON photos(event_id);
CREATE INDEX idx_photo_status ON photos(processing_status);
```

#### Deliverables
- Dev server runs at localhost:3000
- Supabase connected with tables created
- S3 bucket created with CORS configured
- Rekognition collection created
- All `.env.local` keys set

---

### Phase 1: Auth + Event Management (Week 2) ✅ COMPLETE

> Login and basic event CRUD — the client can create events.

| Task | Details |
|---|---|
| Login page | Email + password via Supabase Auth |
| Auth middleware | Protect all dashboard routes |
| AuthProvider | Supabase session context |
| Events page | List all events with date, name, photo count |
| Create event form | Name, date, location |
| Event detail page | Shows event info + photo gallery (empty for now) |

#### Deliverables
- Client can log in / log out
- Client can create, view, and delete events
- Unauthorized users see login page

---

### Phase 2: Upload Pipeline (Weeks 3–4) ✅ COMPLETE

> Bulk photo upload with AI processing — the most complex feature.

| Task | Details | Status |
|---|---|---|
| Presigned URL API | `POST /api/upload/presign` — batch presigned URLs | ✅ Done |
| Upload Complete API | `POST /api/upload/complete` — bulk insert photo rows as 'pending', return immediately (Rekognition indexing handled by Lambda) | ✅ Done |
| Photos API | `GET /api/photos` (with eventId filter), `GET/DELETE /api/photos/[photoId]` | ✅ Done |
| DropZone UI | Drag-and-drop, select files, show queue | ✅ Done |
| Direct S3 upload | Browser → S3 using presigned URLs (10 concurrent) | ✅ Done |
| Upload progress UI | Per-file progress bars, overall completion % | ✅ Done |
| Rekognition integration | `IndexFaces` on each uploaded photo | ✅ Done |
| Processing pipeline | Upload → call Rekognition → store face mappings | ✅ Done |
| Status tracking | Show processing status per photo (pending/done/failed) | ✅ Done |
| Upload service | Client-side batch orchestration with concurrency control | ✅ Done |
| Event detail photos | Real photos fetched via API with presigned GET URLs | ✅ Done |

#### Implementation Notes

- **Presigned URLs**: `POST /api/upload/presign` generates S3 PUT URLs with 1-hour expiry. S3 key pattern: `events/{eventId}/{uuid}_{filename}`.
- **Upload orchestration**: Client-side `uploadService.js` manages 10 concurrent uploads via XMLHttpRequest for progress tracking.
- **Processing flow**: S3 ObjectCreated events trigger SQS → Lambda for Rekognition `IndexFaces`, thumbnail/display image generation, and face mapping storage. The API route (`/api/upload/complete`) only inserts photo rows and returns immediately.
- **Photo display**: Event detail page fetches photos via `GET /api/photos?eventId=xxx` with presigned GET URLs generated server-side.
- **Photo deletion**: Removes S3 object, Rekognition face entries, and database records in a single transaction.

#### Risks

| Risk | Mitigation |
|---|---|
| Rekognition 50 TPS limit | Request quota increase before first event |
| Browser crash during large upload | Chunked upload with resume support |
| S3 CORS blocking uploads | Configure CORS on bucket before testing |

---

### Phase 3: Face Search + Download (Weeks 5–6) ✅ COMPLETE

> The core value feature — find a person across thousands of photos.

| Task | Details | Status |
|---|---|---|
| Face search API | `POST /api/search/face` — accepts photo(s), calls SearchFacesByImage | ✅ Done |
| Face search UI (global) | Upload reference photos, select event or search all events | ✅ Done |
| Face search UI (per-event) | EventFaceSearch component on event detail page | ✅ Done |
| Results display | Grid of matching photos with confidence scores | ✅ Done |
| Photo lightbox | Full-screen view with zoom (1x–3x), keyboard nav, drag panning | ✅ Done |
| Single download | Download from lightbox with custom filename prompt | ✅ Done |
| Bulk download (presigned URLs) | Select multiple → download via hidden iframes with filename prefix | ✅ Done |
| Batch download (ZIP) | `POST /api/photos/download/batch` — server-side ZIP streaming | ✅ Done |
| Search history | Recent searches with result counts | ⬜ Not implemented |

#### User Flow
```
Client uploads reference photo of a person
        ↓
Selects event to search within (or "all events")
        ↓
App calls Rekognition.SearchFacesByImage
        ↓
Returns matching FaceIds → looks up photo_ids
        ↓
Shows matching photos in a grid
        ↓
Client selects photos → downloads them
```

#### Deliverables
- Client can search by face across any event
- Matching photos displayed with confidence scores
- Individual and batch download working

---

### Phase 4: Polish + Testing (Week 7)

> Make it production-ready and test with real data.

| Task | Details |
|---|---|
| UI polish | Clean design, loading states, error messages |
| Responsive design | Works on client's laptop/tablet |
| Upload load test | Test with 1,000 real photos, verify pipeline |
| Face search test | Test with 20+ reference photos, check accuracy |
| Error handling | Graceful failures for API errors, upload failures |
| Security review | All routes protected, S3 URLs expire correctly |

#### Acceptance Criteria

| Metric | Target |
|---|---|
| 1K photos processed | Completes without errors |
| Face search latency | < 3 seconds |
| All routes auth-protected | ✅ |
| No console errors in production | ✅ |

---

### Phase 5: Deployment (Week 8)

> Ship to production.

| Task | Details |
|---|---|
| Deploy to Vercel | Connect GitHub, set env vars |
| Custom domain (optional) | Point client's domain |
| Create client account | Set up login credentials |
| Client training | Walk client through upload + search flow |
| Monitoring | Basic error tracking |

---

### Phase 6: Post-Launch (Ongoing)

| Task | Details |
|---|---|
| Monitor AWS costs | Verify costs match estimates |
| Client feedback | Iterate based on real usage |
| S3 lifecycle rules | Auto-transition old events to cheaper storage |

#### Future Feature Candidates

| Feature | When |
|---|---|
| Search history / recent searches | If client requests it |
| Event archiving | When storage costs grow |
| Multi-user support | If client hires staff |

---

## 6. Timeline Summary

| Phase | Duration | Key Deliverable | Status |
|---|---|---|---|
| **Phase 0**: Setup | Week 1 | Services configured, dev server running | ✅ Complete |
| **Phase 1**: Auth + Events | Week 2 | Login, create events | ✅ Complete |
| **Phase 2**: Upload Pipeline | Weeks 3–4 | Bulk upload → S3 → Rekognition processing | ✅ Complete |
| **Phase 3**: Face Search | Weeks 5–6 | Search by face, download matches | ✅ Complete |
| **Phase 4**: Polish + Testing | Week 7 | UI polish, load testing | ⬜ Pending |
| **Phase 5**: Deployment | Week 8 | Live in production | ⬜ Pending |

**Total: ~8 weeks to production.**

---

## 7. Recommended Next Steps

1. **Request AWS quota increases in `us-west-1`** — Rekognition IndexFaces TPS + Lambda concurrent executions (see `docs/pre-deployment-checklist.md` Step 5)
2. **Start Phase 4** — UI polish, responsive design, loading states, error handling
3. **Load test with real photos** → upload 1,000+ photos, verify Lambda pipeline end-to-end
4. **Test face search accuracy** → test with 20+ reference photos across different events
5. **Deploy to Vercel** → see `docs/pre-deployment-checklist.md` Steps 6–8

## 8. Tech Stack Updates

| Change | From | To | Date |
|---|---|---|---|
| Next.js version | 14.x | 16.1.6 | March 2026 |
| React version | 18.x | 19.2.4 | March 2026 |
| Middleware convention | `middleware.js` | `proxy.js` (Next.js 16) | March 2026 |
| Image optimization | — | `sharp` 0.34.5 installed | March 2026 |
