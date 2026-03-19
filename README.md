# PaksitPhotos

Internal admin tool for marathon event photo management with AI-powered face search.

## What It Does

1. Client logs in → creates a marathon event
2. Uploads 10,000–20,000 photos directly to AWS S3
3. AI (AWS Rekognition) indexes all faces automatically
4. Client uploads a reference photo → app finds all matching photos
5. Client downloads matches and edits locally

## Tech Stack

| Layer | Technology |
|---|---|
| **Frontend + Backend** | Next.js 16 (App Router + API Routes) |
| **Database + Auth** | Supabase |
| **AI (Face Search)** | AWS Rekognition |
| **Photo Storage** | AWS S3 |
| **Background Processing** | AWS Lambda (SAM) + SQS |
| **Deployment** | Vercel (Next.js) + AWS SAM (Lambda) |

## Getting Started

1. Clone the repo
2. Copy `.env.example` to `.env.local` and fill in your keys
3. Install dependencies: `npm install`
4. Run development server: `npm run dev`
5. Open [http://localhost:3000](http://localhost:3000)

## Project Structure

```
src/
├── app/              # Next.js pages + API routes
│   ├── (auth)/       # Login page
│   ├── (dashboard)/  # Events, upload, face search
│   └── api/          # Backend API route handlers
├── components/       # Reusable UI components
│   ├── ui/           # Generic primitives (Button, Modal, etc.)
│   ├── gallery/      # Photo grid, lightbox
│   ├── search/       # Face search components
│   ├── upload/       # Upload components
│   └── layout/       # Header, Sidebar, Footer
├── services/         # Business logic layer
├── providers/        # Client-side context providers
├── constants/        # App-wide constants
├── lib/              # External service configs (Supabase, AWS)
├── hooks/            # Custom React hooks
└── store/            # Zustand state management
```

## File Conventions

| Rule | Convention |
|---|---|
| **Pages** | `.jsx` — PascalCase directories |
| **API routes** | `.js` — server-only, no JSX |
| **Components** | `.jsx` — PascalCase (e.g., `PhotoCard.jsx`) |
| **Hooks** | `.js` — camelCase with `use` prefix |
| **Services** | `.js` — camelCase with `Service` suffix |
| **Imports** | Use `@/` alias (e.g., `import { Button } from '@/components/ui'`) |

## Documentation

- [Project Plan](./docs/project_plan.md) — phased development roadmap
- [Pre-Deployment Checklist](./docs/pre-deployment-checklist.md) — migration status & deployment steps
- [AWS Pricing Estimate](./docs/aws_pricing_estimate.md) — cost breakdown
- [S3 Lifecycle Rules](./docs/s3_lifecycle_rules.md) — auto-cleanup & storage tiering
- [AWS Infrastructure](./aws/README.md) — SAM stack setup & operations
