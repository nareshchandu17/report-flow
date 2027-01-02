# ReportFlow

**A background reporting engine for turning large CSV datasets into branded PDF documents.**

[Live Demo](https://report-flow-five.vercel.app) · [API Health](https://report-flow-lejn.onrender.com/health) · [Source](https://github.com/nareshchandu17/report-flow) · [Architecture](#architecture) · [Benchmarks](#performance-benchmarks) · [Local setup](#quickstart)

> **Live Deployment:** [https://report-flow-five.vercel.app](https://report-flow-five.vercel.app)  
> Backend API & BullMQ Worker: [https://report-flow-lejn.onrender.com/health](https://report-flow-lejn.onrender.com/health) *(Free-tier backend may take ~30–50s to wake on first cold request.)*

## Project at a glance

| 10,000 rows | 500 rows | 6,155 ms | +3.41 MB |
|---|---|---|---|
| Neon PostgreSQL benchmark input | Cursor batch size | End-to-end stream + PDF render | Peak heap delta |

These figures come from the recorded benchmark runs below. Results depend on hardware, input and runtime conditions.

## Design direction

The public showcase at `/` introduces the project. The application dashboard lives at `/dashboard` and the report editor at `/builder`.

The showcase uses an original document illustration, an animated sheet assembly and a restrained editorial layout. References include [ORDOO on Framer](https://framer.com/marketplace/templates/ordoo) for technical typography, [ZYPHRA](https://framer.com/marketplace/templates/zyphra) for developer-facing proof points, [Averi’s Awwwards-recognized case study](https://bybrightstudios.com/case-study/averi-ai) for narrative motion, and [Vercel](https://vercel.com/) for product-led demonstrations.

PageSpeed scores require a deployed URL and a measured run. No production score is claimed here.

Background PDF report generator with dynamic CSV ingestion, automatic schema inference, custom formula metrics, drag-and-drop report builder, and cursor-based streaming — built with Node.js, Express, BullMQ, Redis, Prisma, and Next.js.

<p align="left">
  <a href="https://report-flow-five.vercel.app"><img src="https://img.shields.io/badge/Live_Demo-Vercel-000000?style=flat-square&logo=vercel" alt="Live Demo"></a>
  <a href="https://report-flow-lejn.onrender.com/health"><img src="https://img.shields.io/badge/API-Render-46E3B7?style=flat-square&logo=render&logoColor=black" alt="API on Render"></a>
  <a href="https://github.com/nareshchandu17/report-flow/actions/workflows/ci.yml"><img src="https://img.shields.io/github/actions/workflow/status/nareshchandu17/report-flow/ci.yml?branch=main&style=flat-square&logo=github&label=build" alt="Build Status"></a>
  <img src="https://img.shields.io/badge/TypeScript-5.9.3-blue?style=flat-square" alt="TypeScript">
  <img src="https://img.shields.io/badge/Next.js-16.5.3-black?style=flat-square" alt="Next.js">
  <img src="https://img.shields.io/badge/React-19.2.8-61DAFB?style=flat-square" alt="React">
  <img src="https://img.shields.io/badge/Express-4.22.2-lightgrey?style=flat-square" alt="Express">
  <img src="https://img.shields.io/badge/BullMQ-5.81.6-red?style=flat-square" alt="BullMQ">
  <img src="https://img.shields.io/badge/Redis-7-red?style=flat-square" alt="Redis">
  <img src="https://img.shields.io/badge/Node.js-22.x-green?style=flat-square" alt="Node.js">
  <img src="https://img.shields.io/badge/PostgreSQL-Neon-4169E1?style=flat-square" alt="Neon PostgreSQL">
  <img src="https://img.shields.io/badge/Prisma-5.22.0-38bdf8?style=flat-square" alt="Prisma">
  <img src="https://img.shields.io/badge/PDFKit-0.15.2-orange?style=flat-square" alt="PDFKit">
</p>

---

## Overview

Generating PDF reports synchronously inside an HTTP request blocks the Node.js event loop and leads to timeouts as datasets grow.

ReportFlow offloads report generation to background workers using a Redis-backed BullMQ queue (`:6390`). The Express API (`:4000`) validates requests and returns `202 Accepted` immediately, while background workers handle indexed cursor-based streaming aggregation, AST-based formula evaluation, and `worker_threads` PDF rendering written atomically to disk.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="./architecture-dark.jpg">
  <source media="(prefers-color-scheme: light)" srcset="./architecture-light.png">
  <img alt="ReportFlow Architecture" src="./architecture.png">
</picture>

---

## Features

- **Dynamic CSV Ingestion**: Upload any valid tabular CSV with UTF-8 BOM stripping, quoted values, commas inside quotes, duplicate header disambiguation, and malformed-row tracking.
- **Automatic Schema Detection & Overrides**: Conservative type inference (`String`, `Integer`, `Decimal`, `Boolean`, `Date`, `DateTime`, `Unknown`) with bounded streaming sampling and user-editable type overrides.
- **Dynamic Analytics & Native Vector Charts**: Streaming dataset, numeric (Welford online mean/std-dev, reservoir median, histograms), categorical, and date/time statistics with PDFKit vector charts (completeness bar, histograms, horizontal bars, line charts, scatter plots).
- **Custom Formula Metrics**: Safe recursive-descent AST evaluator (zero `eval()`/`new Function()`) supporting `+`, `-`, `*`, `/`, `%`, comparisons, `IF()`/ternary conditionals, `ABS()`, `ROUND()`, `MIN()`, `MAX()`, `SUM()`, dependency resolution, cycle detection, and row-level error tracking.
- **Custom Report Builder (`/builder`)**: Drag-and-drop widget reordering (with keyboard move buttons), `1-col`/`2-col` sizing, 4 theme presets (`executive_slate`, `editorial_noir`, `minimal_ivory`, `corporate_cobalt`), custom hex colors, fonts, and validated PNG/JPEG brand logo uploads (`<= 2 MB`, magic-byte verified).
- **High-Volume Streaming**: Keyset cursor pagination (`@@index([datasetId, id])`), single-pass running accumulators, bounded top-N sorting, `worker_threads` PDF offloading, and atomic temp-file writes to disk.
- **Security & Reliability**: Startup env validation (`JWT_SECRET` required), strict owner-scoped authorization across datasets, templates, logos, previews, and PDF downloads (`401`/`403`), path traversal checks, stable BullMQ `jobId` deduplication, queue retention limits, `/health` DB+Redis checks, and graceful shutdown.

---

## Performance Benchmarks

### End-to-End Comparison: 5,000 (Legacy Baseline) vs. 10,000 Records (Live Neon PostgreSQL)

| Metric | 5,000 Records (Legacy Baseline) | 10,000 Records (Neon PostgreSQL + `worker_threads`) |
|---|---|---|
| **Data Integrity** | **100% match** (0 dropped) | **100% match** (`$2,622,500.00`, `$0.00` diff) |
| **Cursor Stream Aggregation** | N/A (single SQL query) | `4,953 ms` (20 × 500-row remote keyset batches) |
| **PDF Render Time** | In-process | `1,203 ms` (`worker_threads`, atomic write, `14.8 KB` / `15,191 B`) |
| **Total Pipeline Time** | `216 ms – 223 ms` (local) | `6,155 ms` (**1,625 rows/s**, remote Neon RTT) |
| **Baseline / Peak Heap** | N/A | `8.08 MB` → `11.49 MB` (**+3.41 MB** delta) |
| **Peak RSS Memory** | N/A | `107.27 MB` |
| **Valid `%PDF-` Artifact** | Verified | `true` (`15,191 bytes`) |

### 100,000-Row Dynamic CSV Pipeline (Schema + 4 Formulas + Analytics + Charts + PDF)

| Rows | Total Time | Peak Heap Used | RSS |
|---:|---:|---:|---:|
| **5,000** | **769 ms** | 24.5 MB | 82.0 MB |
| **50,000** | **2,508 ms** | 45.1 MB | 119.3 MB |
| **100,000** | **4,913 ms** | 49.3 MB | 136.3 MB |

To run the benchmarks yourself:
```bash
npm run test:benchmark   # 5,000-record legacy benchmark
npm run benchmark:10k    # 10,000-record streaming + worker_threads benchmark
```

---

## Architecture

### How a Report is Generated

```mermaid
sequenceDiagram
    autonumber
    actor Client as Browser (:3005)
    participant API as Express API (:4000)
    participant Redis as Redis / BullMQ (:6390)
    participant Worker as Worker Process
    participant Thread as PDF worker_thread
    participant DB as Neon PostgreSQL (Prisma)
    participant Disk as Local Storage

    Client->>API: POST /api/reports (datasetId, templateId/layoutConfig)
    API->>DB: Save ReportJob (status: 'QUEUED', layoutSnapshot)
    API->>Redis: Enqueue jobId (no CSV/dataset payload in Redis)
    API-->>Client: 202 Accepted { jobId }

    Redis->>Worker: Worker picks up job
    Worker->>DB: Status 'PROCESSING' (progress: 10%)
    loop 500-row keyset cursor batches
        Worker->>DB: streamDatasetOrders(datasetId, 500)
        Worker->>DB: Update progress (10% → 70%) & rowsProcessed
    end
    Worker->>Thread: Offload PDFKit render (progress: 75%)
    Thread->>Disk: Write temp PDF → atomic rename
    Thread-->>Worker: { storagePath, sizeBytes }
    Worker->>DB: Store ReportArtifact & telemetry (COMPLETED, 100%)

    Client->>API: GET /api/reports/:id/download (Bearer JWT)
    API->>Disk: Verify containment & stream PDF
    API-->>Client: 200 OK (application/pdf)
```

---

## Tech Stack & Core Dependencies

| Workspace | Key Dependencies |
|---|---|
| `apps/web` (`:3005`) | `next@16.5.3`, `react@19.2.8`, `recharts@3.10.1`, `lucide-react@1.31.0`, `framer-motion@13.1.0`, `tailwindcss@4.3.3` |
| `apps/api` (`:4000`) | `express@4.22.2`, `bullmq@5.81.6`, `jsonwebtoken@9.0.3`, `bcrypt@6.0.0`, `multer@2.5.0`, `papaparse@5.7.2`, `pino@8.21.0`, `pino-http@9.0.0`, `cors@2.8.6`, `zod@3.25.76` |
| `apps/worker` | `bullmq@5.81.6`, `ioredis@5.11.1`, `pdfkit@0.15.2`, Node.js `worker_threads` |
| `packages/database` | `@prisma/client@5.22.0`, `prisma@5.22.0` (Neon PostgreSQL) |
| `packages/shared` | `zod@3.25.76` (shared schemas, streaming CSV parser, type inference, analytics, AST formula engine, layout contracts) |

---

## Project Structure

```
report-flow/
├── apps/
│   ├── api/          # Express REST API (:4000) — auth, datasets, formulas, templates, branding, reports
│   ├── web/          # Next.js 16 app (:3005) — dashboard, /import studio, /builder, /reports
│   └── worker/       # BullMQ worker + worker_threads PDFKit renderer & vector charts
├── packages/
│   ├── database/     # Prisma schema, migrations, seed, cursor-streaming aggregations
│   └── shared/       # Zod schemas, CSV parser, schema inference, analytics, formulas, layout types
├── docs/benchmarks/  # Benchmark documentation and logs
├── scripts/          # 5k & 10k benchmark scripts
└── docker-compose.yml
```

---

## Quickstart

### Prerequisites
- Node.js 20 or 22
- Docker (for Redis on port `6390`)
- npm 10+

### 1. Install dependencies
```bash
git clone https://github.com/nareshchandu17/report-flow.git
cd report-flow
npm install
```

### 2. Set up environment
```bash
cp .env.example .env
```

Ensure `.env` contains consistent ports and paths:
```env
DATABASE_URL="postgresql://USER:PASSWORD@HOST-pooler.neon.tech/neondb?sslmode=require"
DIRECT_URL="postgresql://USER:PASSWORD@HOST.neon.tech/neondb?sslmode=require"
REDIS_URL="redis://127.0.0.1:6390"
PORT=4000
CORS_ORIGIN="http://localhost:3005"
NEXT_PUBLIC_API_URL="http://localhost:4000/api"
JWT_SECRET="replace-with-a-strong-secret"
```

### 3. Start Redis, build packages, migrate & seed
```bash
docker compose up -d
npm run build:packages
npm run db:migrate:deploy
npm run db:seed
```

### 4. Run the app
```bash
npm run dev
```

- **Frontend (Web)**: http://localhost:3005
  - Dashboard: http://localhost:3005
  - CSV Upload, Schema & Formula Studio: http://localhost:3005/import
  - Custom Report Builder: http://localhost:3005/builder
  - Reports History: http://localhost:3005/reports
- **API**: http://localhost:4000 (`GET /health` checks PostgreSQL + Redis)
- **Redis**: `127.0.0.1:6390`
- **Worker**: Runs in the background listening on `report-generation-queue`

---

## API Summary

| Endpoint | Method | Description |
|---|---|---|
| `/health` | `GET` | Active Prisma DB & Redis health check (`503` if degraded) |
| `/api/auth/register` | `POST` | Register user account (`201`, `409` on duplicate email) |
| `/api/auth/login` | `POST` | Authenticate & receive JWT token |
| `/api/datasets` | `GET` | List user's datasets |
| `/api/datasets/upload-file` | `POST` | Stream multipart CSV upload + automatic schema detection |
| `/api/datasets/:id/schema` | `GET` / `PATCH` | Inspect detected schema & sample rows / save type overrides |
| `/api/datasets/:id/formulas` | `GET` / `POST` | List / create calculated formula metrics |
| `/api/datasets/:id/formulas/:formulaId` | `PUT` / `DELETE` | Update / delete calculated metric (dependency-safe) |
| `/api/datasets/:id/formulas/validate` | `POST` | Server-side AST syntax, reference & cycle validation |
| `/api/datasets/:id/formulas/preview` | `POST` | Preview calculated values on actual CSV sample rows |
| `/api/datasets/create` | `POST` | Create dynamic or legacy mapped dataset |
| `/api/templates` | `GET` / `POST` | List / save custom report layout templates |
| `/api/templates/:id` | `GET` / `PATCH` / `DELETE` | Read / update / delete owned template |
| `/api/branding/logo` | `POST` | Upload PNG/JPEG brand logo (`<= 2 MB`, magic-byte verified) |
| `/api/branding/logo/:id` | `GET` / `DELETE` | Stream / delete owned brand logo |
| `/api/reports/preview` | `GET` | Live analytics & multi-chart preview (owner-scoped) |
| `/api/reports` | `POST` | Queue report job (`202 Accepted`, immutable snapshot) |
| `/api/reports` | `GET` | List user's reports (paginated, filterable) |
| `/api/reports/:id` | `GET` | Job status, progress, and telemetry (`rowsProcessed`, `durationMs`, `peakHeapMB`) |
| `/api/reports/:id/download` | `GET` | Authenticated PDF download (`401`/`403` enforced) |
| `/api/reports/:id/retry` | `POST` | Retry a failed report job |
| `/api/reports/:id` | `DELETE` | Delete report record and its artifact from disk |

---

## Testing

```bash
# Run all API and worker Jest suites (12 suites, 43 tests)
npm test

# Run ESLint on the web frontend
npm run lint --workspace=web

# Run benchmarks
npm run test:benchmark
npm run benchmark:10k

# Build all packages and applications
npm run build
```

---

## Sample Report

![Sample Report](./pdf-screenshot.png)

---

## Production Deployment

ReportFlow is deployed end-to-end on a **\$0 zero-card production stack**:

| Layer | Service | URL / Notes |
|---|---|---|
| **Frontend (`apps/web`)** | **Vercel** | [https://report-flow-five.vercel.app](https://report-flow-five.vercel.app) |
| **API + BullMQ Worker** | **Render** (`render.yaml` / `start:combined`) | [https://report-flow-lejn.onrender.com/health](https://report-flow-lejn.onrender.com/health) |
| **Database** | **Neon PostgreSQL** | Pooled `DATABASE_URL` + direct `DIRECT_URL` migrations |
| **Queue & Rate Limiter** | **Upstash Redis** | TLS (`rediss://`) for BullMQ + distributed rate limiting |
| **Transactional Email** | **Brevo** | Email verification & password reset flows |

---

## Roadmap

### Completed
- **Production Deployment (\$0 Stack)**: Deployed live on Vercel + Render (`start:combined` API & worker supervisor) + Neon PostgreSQL + Upstash Redis (`rediss://`) + Brevo transactional email (verification & password reset).
- **Dynamic & Schema-Agnostic CSV Ingestion**: Streaming arbitrary CSV parser, automatic type inference with user overrides, dynamic statistical analytics, vector charts, and safe AST-based custom formula metrics.
- **High-Volume Streaming & Thread Offloading**: Indexed keyset cursor pagination (`500`-row batches), single-pass running accumulators, Node.js `worker_threads` PDF offloading, atomic disk writes, and verified 10,000-row live Neon PostgreSQL benchmark (`+3.41 MB` peak heap delta).
- **Custom Report Builder & Visual Layouts**: Drag-and-drop widget ordering, 4 theme presets, custom colors/fonts, validated PNG/JPEG brand logo uploads, template CRUD with immutable `layoutSnapshot` per job, and live multi-chart `recharts` preview.

### Future Enhancements
- **Cloud Object Storage & Webhooks**: Wire the standalone Cloudflare R2 SigV4 adapter (`packages/shared/src/storage/r2.ts`) for multi-instance persistent PDFs/uploads with pre-signed download URLs and outbound completion webhooks.
- **Team Workspaces & API Access**: Multi-tenant workspaces with role-based access control (RBAC) and scoped API tokens for headless programmatic reporting.
- **JSON / NDJSON Ingestion**: Extend dynamic ingestion beyond CSV to structured JSON and newline-delimited JSON datasets.

---

## License

MIT
