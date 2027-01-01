# ReportFlow

**A background reporting engine for turning large CSV datasets into branded PDF documents.**

[Source](https://github.com/nareshchandu17/report-flow) · [Architecture](#architecture) · [Benchmarks](#performance-benchmarks) · [Local setup](#getting-started)

## Project at a glance

| 10,000 rows | 500 rows | 655 ms | +3.69 MB |
|---|---|---|---|
| End-to-end benchmark input | Cursor batch size | Warm background processing | Standalone peak heap delta |

These figures come from the recorded benchmark runs below. Results depend on hardware, input and runtime conditions.

## Design direction

The public showcase at `/` introduces the project. The application dashboard lives at `/dashboard` and the report editor at `/builder`.

The showcase uses an original document illustration, an animated sheet assembly and a restrained editorial layout. References include [ORDOO on Framer](https://framer.com/marketplace/templates/ordoo) for technical typography, [ZYPHRA](https://framer.com/marketplace/templates/zyphra) for developer-facing proof points, [Averi’s Awwwards-recognized case study](https://bybrightstudios.com/case-study/averi-ai) for narrative motion, and [Vercel](https://vercel.com/) for product-led demonstrations.

PageSpeed scores require a deployed URL and a measured run. No production score is claimed here.

Background PDF report generator with dynamic CSV ingestion, automatic schema inference, custom formula metrics, drag-and-drop report builder, and cursor-based streaming — built with Node.js, Express, BullMQ, Redis, Prisma, and Next.js.

<p align="left">
  <a href="https://github.com/nareshchandu17/report-flow/actions/workflows/ci.yml"><img src="https://img.shields.io/github/actions/workflow/status/nareshchandu17/report-flow/ci.yml?branch=main&style=flat-square&logo=github&label=build" alt="Build Status"></a>
  <img src="https://img.shields.io/badge/TypeScript-5.3+-blue?style=flat-square" alt="TypeScript">
  <img src="https://img.shields.io/badge/Next.js-16.3.1-black?style=flat-square" alt="Next.js">
  <img src="https://img.shields.io/badge/React-19.2.8-61DAFB?style=flat-square" alt="React">
  <img src="https://img.shields.io/badge/Express-4.18.2-lightgrey?style=flat-square" alt="Express">
  <img src="https://img.shields.io/badge/BullMQ-5.0-red?style=flat-square" alt="BullMQ">
  <img src="https://img.shields.io/badge/Redis-7-red?style=flat-square" alt="Redis">
  <img src="https://img.shields.io/badge/Node.js-22.x-green?style=flat-square" alt="Node.js">
  <img src="https://img.shields.io/badge/Prisma-5.22-38bdf8?style=flat-square" alt="Prisma">
  <img src="https://img.shields.io/badge/PDFKit-0.15-orange?style=flat-square" alt="PDFKit">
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

### End-to-End Comparison: 5,000 vs. 10,000 Records

| Metric | 5,000 Records (Baseline) | 10,000 Records (Cursor Stream + `worker_threads`) |
|---|---|---|
| **Data Integrity** | **100% match** (0 dropped) | **100% match** (`$2,622,500.00`, `$0.00` diff) |
| **API Enqueue (`POST /api/reports`)** | `13.39 ms – 30.71 ms` | `77.04 ms` (warm) / `266.45 ms` (cold) |
| **Batched DB Ingestion** | `814 ms` (100-row batches) | `1,130 ms` (warm) / `4,105 ms` (cold, 500-row batches) |
| **Background Worker Processing** | `216 ms – 223 ms` (SQL agg + PDF) | `655 ms` (warm, **15,267 rows/s**) / `2,430 ms` (cold, **4,115 rows/s**) |
| **Cursor Stream Aggregation** | N/A (single SQL query) | `291 ms` (500-row keyset batches) |
| **PDF Render Time** | In-process | `1,812 ms` (`worker_threads`, atomic write, `15.2 KB`) |
| **Peak Heap Delta** | N/A | **+3.69 MB** (standalone) / **+8.80 MB** (full E2E) |
| **End RSS Memory** | N/A | `102.18 MB` (standalone) / `128.80 MB` (full E2E) |
| **Download Auth Matrix** | Unverified | Unauth `401` · Other user `403` · Owner `200` (`%PDF-`) |
| **Progress Milestones** | `10% → 60% → 80% → 100%` | `16% → 22% → … → 70% → 75% → 95% → 100%` |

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
    participant DB as SQLite (Prisma)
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
| `apps/web` (`:3005`) | `next@16.3.1`, `react@19.2.8`, `recharts@3.10.1`, `lucide-react@1.31.0`, `framer-motion@13.1.0`, `tailwindcss@4` |
| `apps/api` (`:4000`) | `express@4.18.2`, `bullmq@5.0.0`, `jsonwebtoken@9.0.3`, `bcrypt@6.0.0`, `multer@2.4.0`, `papaparse@5.7.0`, `pino@8.19.0`, `cors@2.8.5` |
| `apps/worker` | `bullmq@5.0.0`, `ioredis@5.3.2`, `pdfkit@0.15.0`, Node.js `worker_threads` |
| `packages/database` | `@prisma/client@5.22.0`, `prisma@5.10.2` (SQLite) |
| `packages/shared` | `zod@3.22.4` (shared schemas, streaming CSV parser, type inference, analytics, AST formula engine, layout contracts) |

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
DATABASE_URL="file:./packages/database/prisma/report.db"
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
- **API**: http://localhost:4000 (`GET /health` checks SQLite + Redis)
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

## Roadmap

### Completed
- **Dynamic & Schema-Agnostic CSV Ingestion**: Streaming arbitrary CSV parser, automatic type inference with user overrides, dynamic statistical analytics, vector charts, and safe AST-based custom formula metrics.
- **High-Volume Streaming & Thread Offloading**: Indexed keyset cursor pagination (`500`-row batches), single-pass running accumulators, Node.js `worker_threads` PDF offloading, atomic disk writes, and verified 10,000-row benchmark (`+3.69 MB` peak heap delta).
- **Custom Report Builder & Visual Layouts**: Drag-and-drop widget ordering, 4 theme presets, custom colors/fonts, validated PNG/JPEG brand logo uploads, template CRUD with immutable `layoutSnapshot` per job, and live multi-chart `recharts` preview.

### Future Enhancements
- **Cloud Storage & Event Notifications**: S3 / Cloudflare R2 object storage with pre-signed download URLs, automated email delivery (Resend/SendGrid), and outbound webhook callbacks on job completion.
- **Team Workspaces & API Access**: Multi-tenant workspaces with role-based access control (RBAC) and scoped API tokens for headless programmatic reporting.
- **JSON Ingestion & PostgreSQL Migration**: Extend ingestion beyond CSV to structured JSON/NDJSON and add a PostgreSQL deployment profile for high-concurrency multi-writer production workloads.

---

## License

MIT
