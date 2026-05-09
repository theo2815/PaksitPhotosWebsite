# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## Project Overview

PaksitPhotos is an internal admin tool for marathon event photo management with AI-powered face search. The core flow: admins create events → upload 10k–20k photos → AWS Lambda indexes faces → users upload a reference photo → Rekognition finds matching photos → download results.

## Knowledge Base — READ FIRST EVERY SESSION

**Mandatory.** Before doing any work in this repo, read the project's "second brain" Obsidian vault:

```
C:\Users\Theo Cedric Chan\Documents\Obsidian Vault\PaksitPhotosWebsite
```

1. **Always start with `HOME.md`** — it's the navigation map. Decide which folders to load based on the task at hand.
2. **Then read `meta/agent-guide.md`** — explains read-order, verification rules, and when to update the vault.
3. Pull only the specific notes you need from the folders below; do not read the entire vault.

### Folder map (what's where)

- `01-architecture/` — system overview, data flow, tech stack, glossary
- `02-features/` — one note per shippable feature (upload-pipeline, face-search, share-album, batch-download, event-lifecycle, auth-and-sessions)
- `03-data/` — schema reference, migrations log, RLS + grants
- `04-infra/` — AWS overview, lambda-faceindexer, lambda-cleanup, env-vars, deployment
- `05-api-reference/` — admin routes, public-share routes, auth routes
- `06-runbooks/` — copy/paste operational playbooks (reprocess, backfill, DLQ, share rotation, manual cleanup)
- `07-decisions/` — ADRs (architecture decision records, sequence-numbered)
- `08-incidents/` — postmortems (template ready)
- `meta/` — vault conventions, agent-guide

### Routing by intent

| Task | Read |
|---|---|
| "How does feature X work?" | `02-features/<feature>.md` |
| "How do I do X in production?" | `06-runbooks/<task>.md` |
| "Why is it built this way?" | `07-decisions/` |
| "What's the schema?" | `03-data/schema-reference.md` |
| Touching AWS / Lambda / deploy | `04-infra/` |
| Touching auth, RLS, share-token security | `02-features/auth-and-sessions.md`, `03-data/rls-and-grants.md`, ADRs 0001 + 0004 |

### Verification rule

The vault is a *map*; the source code is the *territory*. A note is a claim that something existed when it was written. **Before recommending action based on a note, verify the file paths and code it references still exist** (use Glob/Grep). If a note conflicts with the code, trust the code and update the note.

### Update the vault as part of the work

When you complete one of these, update the vault in the same task:

- **Shipped a new feature** → new note in `02-features/`, link from `HOME.md`. Add an ADR in `07-decisions/` if a non-obvious tradeoff was made.
- **Resolved a production incident** → copy `08-incidents/_template.md` into a new postmortem. Add a runbook if the response is reusable.
- **Changed the DB schema** → update `03-data/schema-reference.md` and add a one-liner to `03-data/migrations-log.md`.
- **Renamed/moved a file** referenced by the vault → update every `Source files:` mention.
- **Made a major architecture decision** → write a new sequence-numbered ADR. Don't bury it in commit messages.

When in doubt, default to *not* updating — better stale-but-honest than wrong. Flag the gap to the user.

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
