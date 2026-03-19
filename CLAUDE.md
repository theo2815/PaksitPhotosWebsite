# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## Project Overview

PaksitPhotos is an internal admin tool for marathon event photo management with AI-powered face search. The core flow: admins create events → upload 10k–20k photos → AWS Lambda indexes faces → users upload a reference photo → Rekognition finds matching photos → download results.

## Commands

```bash
npm run dev       # Start Next.js dev server
npm run build     # Production build
npm run lint      # ESLint
npm test          # Jest tests
```

## Tech Stack

- **Frontend + API**: Next.js 16 App Router (`src/app/`)
- **Database + Auth**: Supabase (Postgres with RLS)
- **Storage**: AWS S3 (direct browser uploads via presigned URLs)
- **AI**: AWS Rekognition (face indexing + search)
- **Background Processing**: AWS Lambda (SAM) triggered via SQS from S3 events
- **Deployment**: Vercel (Next.js) + AWS SAM (Lambda)

## File Conventions

- `.jsx` for pages and components
- `.js` for API routes, services, hooks, and utilities
- `@/` import alias maps to `src/`
- CSS Modules co-located with components (e.g., `PhotoCard.module.css`)

## Architecture

### Data Flow

1. Browser uploads photos directly to S3 via presigned PUT URLs (`/api/upload/presign`)
2. S3 ObjectCreated event → SQS → **FaceIndexer Lambda** (`aws/lambda/index.mjs`)
   - Calls Rekognition `IndexFaces`, stores mappings in `face_mappings` table
   - Generates thumbnails + display images via Sharp, stores display URLs
3. Face search: POST `/api/search/face` with reference image → `SearchFacesByImage` → lookup `photo_id`s → presigned S3 URLs

### API Layer (`src/app/api/`)

All routes follow this pattern:
- Auth check via `requireAuth()` from `src/lib/supabase/server.js`
- Use `getSupabaseServerClient()` (RLS-aware) for user-scoped queries, `getSupabaseAdminClient()` (service role) for admin operations
- Return `{ data, pagination? }` on success or `{ error }` on failure

### Services vs Hooks

- **`src/services/`** — business logic that can run server or client-side (fetch wrappers calling API routes)
- **`src/hooks/`** — React hooks that consume services and manage component state
- **`src/lib/aws/`** — AWS SDK singletons (server-only: `s3.js`, `rekognition.js`)
- **`src/lib/supabase/`** — Supabase clients: `server.js` (API routes), `client.js` (browser)

### AWS Infrastructure (`aws/`)

Defined in `aws/template.yaml` (SAM):
- **FaceIndexer Lambda**: SQS-triggered, handles Rekognition indexing + image processing
- **Cleanup Lambda**: Daily scheduled, deletes expired events + associated S3/Rekognition data
- **S3 → SQS notification** requires manual CLI setup post-deploy (documented in SAM template)

### Supabase Schema Key Points

- `face_mappings` table links Rekognition `FaceId` → `photo_id`
- `photos` table includes a `display_url` column (added in migration `007_add_display_url.sql`)
- RLS is enforced; use admin client only when bypassing RLS is intentional

## Environment Variables

Required in `.env.local` (see `.env.example`):
- `NEXT_PUBLIC_SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_ANON_KEY`, `SUPABASE_SERVICE_ROLE_KEY`
- `AWS_REGION`, `AWS_ACCESS_KEY_ID`, `AWS_SECRET_ACCESS_KEY`
- `AWS_S3_BUCKET_NAME`, `AWS_REKOGNITION_COLLECTION_ID`, `AWS_SQS_QUEUE_URL`
