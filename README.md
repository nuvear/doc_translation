# TranscreateAI — Agentic Document Translation

**TranscreateAI** is a production-ready, full-stack web application that translates PDF documents using a seven-agent AI pipeline. It preserves the original document's visual layout, typography, colors, and formatting while producing a translated PDF that is structurally identical to the source. The system is built on a React 19 + Express 4 + tRPC 11 stack and demonstrates four modern agentic protocols working together in a single application: **A2A** (Agent-to-Agent), **AG-UI** (Agent-to-UI streaming), **A2UI** (declarative surface rendering), and **OTel** (OpenTelemetry distributed tracing).

---

## Table of Contents

1. [Features](#features)
2. [Architecture Overview](#architecture-overview)
3. [Seven-Agent Pipeline](#seven-agent-pipeline)
4. [PDF Rendering Pipeline](#pdf-rendering-pipeline)
5. [Protocol Layers](#protocol-layers)
6. [Data Model](#data-model)
7. [API Reference](#api-reference)
8. [File Structure](#file-structure)
9. [Prerequisites](#prerequisites)
10. [Environment Variables](#environment-variables)
11. [Local Development](#local-development)
12. [Running Tests](#running-tests)
13. [Known Limitations](#known-limitations)
14. [Cross-Reference Index](#cross-reference-index)

---

## Features

TranscreateAI goes beyond simple machine translation. The pipeline performs **transcreation** — a process that adapts tone, idiom, and cultural register while preserving the source document's intent. Key capabilities include:

- **Format-preserving PDF output.** The translated PDF is rendered with the exact same page dimensions, background colors, font sizes, and text positions as the source. Text is overlaid using PyMuPDF with background-matched rectangles that erase the original text before drawing the translation.
- **Seven specialised agents.** Each agent handles one concern: layout analysis, contextual understanding, translation, wordsmithing, quality assurance, and rendering. Agents communicate via the A2A protocol and stream progress to the UI via AG-UI Server-Sent Events.
- **Real-time streaming dashboard.** The job page shows a live feed of agent events, OTel spans, and translation unit progress as the pipeline runs. No polling — all updates arrive over a persistent SSE connection.
- **Human-in-the-loop gate.** The QA agent can pause the pipeline and surface issues to the user before the renderer runs. The user approves or rejects the translation batch from the UI.
- **Self-healing with supervisor.** A background supervisor polls agent heartbeats every 10 seconds. If an agent goes silent for 45 seconds, the supervisor emits a stall warning and triggers recovery logic.
- **Idempotent checkpointing.** Each agent stage writes a checkpoint to the database before proceeding. If the pipeline is interrupted and restarted, completed stages are skipped and processing resumes from the last checkpoint.
- **CJK font support.** Japanese, Chinese, and Korean text is rendered using Noto Sans CJK fonts via PyMuPDF's `fontname` + `fontfile` registration API, which is required for correct multi-byte Unicode glyph rendering.

---

## Architecture Overview

The application is a single Node.js process that serves both the React frontend (via Vite in development, static files in production) and the Express API backend. All backend communication from the frontend uses **tRPC** procedures, which provide end-to-end type safety without a separate REST contract file.

```
┌─────────────────────────────────────────────────────────────────┐
│  Browser (React 19 + Tailwind 4)                                │
│  ┌──────────────┐  ┌──────────────┐  ┌──────────────────────┐  │
│  │  UploadPage  │  │   JobPage    │  │     ReviewPage       │  │
│  │  (file drop, │  │  (live SSE   │  │  (translation units, │  │
│  │   settings)  │  │   dashboard) │  │   QA issues, PDF DL) │  │
│  └──────────────┘  └──────────────┘  └──────────────────────┘  │
│              tRPC (HTTP + SSE)                                  │
└─────────────────────────────────────────────────────────────────┘
                          │
┌─────────────────────────▼───────────────────────────────────────┐
│  Express 4 + tRPC 11 (server/routers.ts)                        │
│  ┌──────────────────────────────────────────────────────────┐   │
│  │  transcreation router                                    │   │
│  │  startJob · cancelJob · resolveHumanInput · getJob       │   │
│  │  listJobs · getTranslationUnits · updateTranslationUnit  │   │
│  │  getQAIssues · resolveQAIssue · getJobEvents             │   │
│  │  getJobSpans · getDocumentMap · getDownloadUrl           │   │
│  └──────────────────────────────────────────────────────────┘   │
│                          │                                       │
│  ┌───────────────────────▼──────────────────────────────────┐   │
│  │  transcreationEngine.ts (1 475 lines)                    │   │
│  │  ┌──────────┐ ┌──────────┐ ┌──────────┐ ┌───────────┐   │   │
│  │  │ Layout   │ │ Context  │ │Translate │ │Wordsmith  │   │   │
│  │  │ Agent    │ │ Analyst  │ │ Agent    │ │ Agent     │   │   │
│  │  └──────────┘ └──────────┘ └──────────┘ └───────────┘   │   │
│  │  ┌──────────┐ ┌──────────────────────────────────────┐   │   │
│  │  │ QA Agent │ │ Renderer Agent                       │   │   │
│  │  └──────────┘ └──────────────────────────────────────┘   │   │
│  └──────────────────────────────────────────────────────────┘   │
│                          │                                       │
│  ┌───────────────────────▼──────────────────────────────────┐   │
│  │  PDF Pipeline                                            │   │
│  │  pdfExtractor.ts → extract_pdf.py (PyMuPDF)             │   │
│  │  pdfRenderer.ts  → render_pdf.py  (PyMuPDF)             │   │
│  └──────────────────────────────────────────────────────────┘   │
│                          │                                       │
│  ┌───────────────────────▼──────────────────────────────────┐   │
│  │  MySQL / TiDB (Drizzle ORM)   │   S3-compatible storage  │   │
│  └──────────────────────────────────────────────────────────┘   │
└─────────────────────────────────────────────────────────────────┘
```

---

## Seven-Agent Pipeline

The pipeline is implemented in `server/transcreationEngine.ts`. Each agent is an async function that reads from and writes to the database, emits SSE events, and calls the LLM via `invokeLLM()`. Agents run sequentially within a single job; the orchestration is implicit in the function call order inside `runTranscreationJob()`.

| # | Agent | Role | Protocol tags |
|---|---|---|---|
| 1 | **Layout Agent** | Receives the extracted document map (pages, regions, bounding boxes). Classifies each region by type (`heading`, `body`, `table_cell`, `caption`, `callout`) and assigns a fit policy (`shrink`, `wrap`, `truncate`). Writes `documentMaps` and `translationUnits` rows. | A2A, MCP |
| 2 | **Context Analyst** | Reads the full document to infer genre, audience, tone, and domain. Produces a `TranslationBrief` that guides all subsequent agents. Identifies do-not-translate terms and builds a terminology glossary. | A2A, MCP |
| 3 | **Translation Agent** | Translates each `translationUnit` from source to target language using the brief. Stores the result in `firstTranslation`. Processes units in batches of 10 for throughput. | A2A, AG-UI |
| 4 | **Wordsmith Agent** | Reviews each `firstTranslation` for naturalness, idiom, and cultural fit. Produces a `wordsmitheRevision`. Also generates a `compressedVersion` for units where the translation is longer than the source (important for tight bounding boxes). | A2A, AG-UI |
| 5 | **QA Agent** | Scores each unit for semantic fidelity, fit risk, and terminology compliance. Writes `qaIssues` rows for any unit with a critical or high severity problem. Optionally pauses the pipeline for human review via a human-in-the-loop gate. | A2A, AG-UI, A2UI |
| 6 | **Renderer Agent** | Calls `renderTranslatedPdf()` which spawns `render_pdf.py` as a Python subprocess. The output PDF is uploaded to S3 and the job status is set to `COMPLETED`. | A2A, AG-UI |

### Self-Healing Infrastructure

The engine includes three reliability mechanisms that operate transparently around the agents:

**Heartbeat registry.** Each agent calls `touchHeartbeat(jobId, agentId)` at the start of every LLM call. The supervisor polls these timestamps every 10 seconds and emits a `AgentStalled` event if any agent has been silent for more than 45 seconds.

**Resilient LLM wrapper.** `resilientLLM()` wraps every `invokeLLM()` call with a 55-second timeout and up to three automatic retries with exponential back-off. Each retry emits an `AgentRetry` event to the SSE stream.

**Idempotent checkpointing.** `commitCheckpoint(jobId, idempotencyKey, data)` writes a checkpoint row before each destructive operation. `hasCheckpoint(jobId, idempotencyKey)` checks for an existing checkpoint at the start of each stage, allowing the pipeline to skip completed work on restart.

---

## PDF Rendering Pipeline

The PDF pipeline is a two-stage process: extraction (reading the source) and rendering (writing the output).

### Extraction — `pdfExtractor.ts` + `extract_pdf.py`

`buildRealDocumentMap(fileBuffer)` writes the source PDF to a temp file, spawns `extract_pdf.py` as a Python subprocess, and parses the JSON output into a `DocumentMapData` object.

`extract_pdf.py` uses **PyMuPDF** (`fitz`) to iterate over every page and every text block. For each block it records:

- Bounding box (`x0`, `y0`, `x1`, `y1`) in top-left-origin coordinates
- Font name, font size, bold/italic flags
- Text color as a hex string (e.g. `#1a1a1a`)
- Alignment hint (`left`, `center`, `right`) inferred from block position relative to page width

Pages that contain only image blocks (e.g. a raster cover page) produce zero text blocks and are passed through unchanged in the output.

### Rendering — `pdfRenderer.ts` + `render_pdf.py`

`renderTranslatedPdf(jobId, sourceFileKey)` fetches the source PDF from S3 via a presigned GET URL, queries all completed `translationUnits` for the job, serialises them to a JSON file, and spawns `render_pdf.py`.

`render_pdf.py` uses **PyMuPDF** to perform format-preserving overlay rendering:

1. **Background sampling.** For each translation unit, the page is rendered to a pixmap at 2× resolution. The median pixel color inside the bounding box is computed using `statistics.median()` on the R, G, and B channels separately. This produces a robust background color estimate even when the region contains subtle gradients.
2. **Cover rectangle.** A filled rectangle in the sampled background color is drawn over the original text, erasing it.
3. **Font resolution.** The renderer searches for the closest available font to the source font name, checking a local `server/fonts/` directory first, then system Noto Sans directories. For CJK target languages (Japanese, Chinese, Korean), `NotoSansCJK-Regular.ttc` is preferred. For Latin scripts, `NotoSans-Regular.ttf` is used as the fallback.
4. **CJK font registration.** For multi-byte Unicode scripts, the font is registered with a short alias (e.g. `notojp`) using PyMuPDF's `fontname=` + `fontfile=` dual-parameter API. Passing only `fontfile=` without `fontname=` causes PyMuPDF to use a single-byte glyph lookup, producing garbled output for CJK characters.
5. **Text fitting.** `compute_fit()` iterates font sizes from the source size down to 35% of the original, wrapping text at each size using `wrap_text_to_lines()`. The largest size at which all lines fit within the bounding box height is used. Line height is set to 1.2× the font size.
6. **Text insertion.** `page.insert_text()` is called with the resolved font, the fitted font size, and the sampled text color. A 3 pt horizontal and 2 pt vertical padding is applied inside the bounding box.

The output PDF is uploaded to S3 and the signed URL is returned to the caller.

---

## Protocol Layers

The application demonstrates four agentic protocols in a single runtime:

| Protocol | Role in this application | Implementation |
|---|---|---|
| **A2A** (Agent-to-Agent) | Defines the task lifecycle for each agent: `submitted → working → completed / failed`. Each agent has an `agentId`, a `taskId`, and a structured `artifact` payload. | `agentRuns`, `agentTasks` tables; `AgentTask` events emitted via SSE |
| **AG-UI** | Real-time event streaming from agents to the browser UI. Events include `TaskStatusUpdate`, `JobStatusUpdate`, `AgentHeartbeat`, `AgentRetry`, `CheckpointSaved`, and `AgentStalled`. | `TranscreationSSEManager` class; `/api/transcreation/stream` SSE endpoint |
| **A2UI** | Declarative surface rendering. The QA agent emits structured `QAIssue` objects that the UI renders as interactive cards with approve/reject controls, without the agent knowing the UI implementation. | `qaIssues` table; `A2UIRender` event type in `JobStreamEvent` |
| **OTel** | Distributed tracing. Every agent call writes a span with `traceId`, `spanId`, `parentSpanId`, start/end timestamps, and token counts. Spans are queryable from the job detail page. | `otelSpans` table; `startSpan()` / `endSpan()` helpers in the engine |

---

## Data Model

The database schema is defined in `drizzle/schema.ts` using Drizzle ORM with a MySQL / TiDB backend.

### Core Tables

| Table | Purpose |
|---|---|
| `users` | Manus OAuth user accounts with `role` enum (`admin` / `user`) |
| `transcreation_jobs` | One row per translation job. Tracks `status`, `sourceFileKey`, `targetLanguage`, `tone`, `domain`, `audience`, and `outputFileKey`. |
| `document_maps` | Stores the extracted `DocumentMapData` JSON for a job (page count, region list, bounding boxes). |
| `translation_units` | One row per translatable text block. Stores `sourceText`, `firstTranslation`, `wordsmitheRevision`, `compressedVersion`, `finalText`, `status`, `confidence`, `fitScore`, `bbox`, `style`, and `semanticRisk`. |
| `qa_issues` | QA findings raised by the QA agent. Each issue has a `severity` (`critical` / `high` / `medium` / `low`), `issueType`, `description`, and `resolved` flag. |
| `job_events` | Append-only log of all `JobStreamEvent` objects emitted during a job. Used to hydrate the UI when a user navigates to a job that is already in progress. |
| `job_spans` | OTel spans for distributed tracing. One row per agent call. |
| `job_checkpoints` | Idempotency records. One row per completed pipeline stage, keyed by `(jobId, idempotencyKey)`. |
| `recovery_history` | Audit log of all recovery actions taken by the supervisor. |

### A2A Demo Tables

| Table | Purpose |
|---|---|
| `agent_runs` | Top-level A2A run record with `status` and `traceId` |
| `agent_tasks` | One task per agent per run, with `artifact` JSON payload |
| `agent_events` | AG-UI event log for the A2A demo dashboard |
| `otel_spans` | OTel spans for the A2A demo |

---

## API Reference

All procedures are defined in `server/routers.ts` and consumed via the tRPC client at `client/src/lib/trpc.ts`.

### `transcreation` Router

| Procedure | Type | Description |
|---|---|---|
| `startJob` | mutation | Upload a document and start the pipeline. Accepts `fileKey`, `fileName`, `fileSize`, `targetLanguage`, `sourceLanguage`, `tone`, `domain`, and `audience`. Returns `{ jobId }`. |
| `cancelJob` | mutation | Cancel an in-progress job by `jobId`. |
| `resolveHumanInput` | mutation | Approve or reject a human-in-the-loop gate. Accepts `jobId`, `approved`, and an optional `note`. |
| `getJob` | query | Fetch a single job record by `jobId`. |
| `listJobs` | query | List all jobs for the current session, ordered by creation time descending. |
| `getTranslationUnits` | query | Fetch all translation units for a job. |
| `updateTranslationUnit` | mutation | Manually edit a translation unit's `finalText`. |
| `getQAIssues` | query | Fetch all QA issues for a job. |
| `resolveQAIssue` | mutation | Mark a QA issue as resolved. |
| `getJobEvents` | query | Fetch the event log for a job (used for UI hydration). |
| `getJobSpans` | query | Fetch OTel spans for a job. |
| `getDocumentMap` | query | Fetch the extracted document map for a job. |
| `getDownloadUrl` | query | Generate a presigned S3 GET URL for the completed output PDF. |
| `getSseClientCount` | query | Return the number of active SSE connections. |

### SSE Endpoint

`GET /api/transcreation/stream?clientId=<id>&jobId=<id>` — establishes a persistent SSE connection. The server pushes `JobStreamEvent` objects as `data:` lines. The client reconnects automatically on disconnect.

### File Upload Endpoint

`POST /api/upload` — accepts a `multipart/form-data` request with a `file` field. Returns `{ key, url }` where `key` is the S3 object key (with a content-hash suffix) and `url` is the `/manus-storage/<key>` path.

---

## File Structure

```
.
├── client/
│   ├── index.html                    # Vite entry point
│   └── src/
│       ├── App.tsx                   # Route definitions
│       ├── index.css                 # Global Tailwind theme
│       ├── main.tsx                  # React root + providers
│       ├── components/
│       │   ├── DashboardLayout.tsx   # Sidebar layout shell
│       │   ├── AIChatBox.tsx         # Reusable chat component
│       │   └── ui/                   # shadcn/ui primitives
│       ├── pages/
│       │   ├── Home.tsx              # Landing page
│       │   ├── Dashboard.tsx         # A2A protocol demo dashboard
│       │   └── transcreation/
│       │       ├── UploadPage.tsx    # File upload + job settings
│       │       ├── JobPage.tsx       # Live SSE job dashboard
│       │       └── ReviewPage.tsx    # Translation review + download
│       └── lib/
│           └── trpc.ts               # tRPC client binding
├── server/
│   ├── routers.ts                    # All tRPC procedures
│   ├── transcreationEngine.ts        # Seven-agent pipeline (1 475 lines)
│   ├── pdfExtractor.ts               # TypeScript wrapper for extract_pdf.py
│   ├── extract_pdf.py                # PyMuPDF text extraction script
│   ├── pdfRenderer.ts                # TypeScript wrapper for render_pdf.py
│   ├── render_pdf.py                 # PyMuPDF format-preserving renderer (507 lines)
│   ├── transcreationDb.ts            # Drizzle query helpers for transcreation tables
│   ├── db.ts                         # General Drizzle query helpers
│   ├── storage.ts                    # S3 storage helpers (storagePut, storageGetSignedUrl)
│   ├── agentEngine.ts                # A2A demo engine
│   ├── agentEngine.test.ts           # 31 unit tests for A2A engine
│   ├── transcreationEngine.test.ts   # 26 unit tests for transcreation engine
│   ├── pdfPipeline.test.ts           # 21 unit tests for PDF pipeline utilities
│   ├── auth.logout.test.ts           # 1 auth test
│   └── _core/                        # Framework plumbing (OAuth, tRPC context, LLM, etc.)
├── shared/
│   ├── transcreationTypes.ts         # All shared TypeScript types and interfaces
│   └── types.ts                      # General shared types
├── drizzle/
│   ├── schema.ts                     # Database table definitions (261 lines)
│   └── relations.ts                  # Drizzle relation definitions
├── references/
│   └── periodic-updates.md           # Heartbeat / scheduled job documentation
├── todo.md                           # Feature and bug tracking
├── package.json
├── tsconfig.json
├── vite.config.ts
└── vitest.config.ts
```

---

## Prerequisites

The following runtimes and packages must be available on the host machine:

| Requirement | Version used | Notes |
|---|---|---|
| **Node.js** | 22.13.0 | Required for the Express server and Vite build |
| **pnpm** | 10.4.1 | Package manager; `npm install -g pnpm` |
| **Python** | 3.12.3 | Required for the PDF pipeline subprocesses |
| **PyMuPDF** | 1.27.2 | `pip install pymupdf`; provides the `fitz` module |
| **Noto Sans CJK fonts** | any | Required for Japanese/Chinese/Korean rendering. On Ubuntu: `sudo apt-get install fonts-noto-cjk` |
| **MySQL / TiDB** | 8.0+ | Any MySQL-compatible database |

---

## Environment Variables

The following environment variables must be set before starting the server. In the Manus WebDev platform these are injected automatically; for local development, create a `.env` file at the project root.

| Variable | Required | Description |
|---|---|---|
| `DATABASE_URL` | Yes | MySQL connection string, e.g. `mysql://user:pass@host:3306/db` |
| `JWT_SECRET` | Yes | Secret used to sign session cookies |
| `VITE_APP_ID` | Yes | Manus OAuth application ID |
| `OAUTH_SERVER_URL` | Yes | Manus OAuth backend base URL |
| `VITE_OAUTH_PORTAL_URL` | Yes | Manus login portal URL (frontend) |
| `OWNER_OPEN_ID` | Yes | Owner's Manus open ID (for owner notifications) |
| `BUILT_IN_FORGE_API_URL` | Yes | Manus built-in API base URL (LLM, storage, notifications) |
| `BUILT_IN_FORGE_API_KEY` | Yes | Bearer token for server-side Manus API calls |
| `VITE_FRONTEND_FORGE_API_KEY` | Yes | Bearer token for frontend Manus API calls |
| `VITE_FRONTEND_FORGE_API_URL` | Yes | Manus built-in API URL for the frontend |

---

## Local Development

```bash
# 1. Install Node.js dependencies
pnpm install

# 2. Install Python dependencies
pip install pymupdf

# 3. Install CJK fonts (Ubuntu / Debian)
sudo apt-get install -y fonts-noto-cjk

# 4. Copy the example environment file and fill in values
cp .env.example .env

# 5. Apply the database schema
#    Generate migration SQL from the Drizzle schema:
pnpm drizzle-kit generate
#    Then apply the generated SQL to your database via the Manus WebDev SQL tool
#    or directly with a MySQL client.

# 6. Start the development server (serves both API and frontend)
pnpm dev
```

The application will be available at `http://localhost:3000`. The Vite dev server proxies all `/api` requests to the Express backend running on the same port.

---

## Running Tests

The test suite uses **Vitest** and covers the core business logic without requiring a database connection or LLM credentials. All tests run in under one second.

```bash
pnpm test
```

Expected output:

```
✓ server/pdfPipeline.test.ts          (21 tests)
✓ server/agentEngine.test.ts          (31 tests)
✓ server/transcreationEngine.test.ts  (26 tests)
✓ server/auth.logout.test.ts          (1 test)

Test Files  4 passed (4)
     Tests  79 passed (79)
  Duration  ~900ms
```

### Test Coverage Areas

`pdfPipeline.test.ts` covers:

- `hexToRgb` color conversion (white, black, mid-tone, invalid input)
- `colorDistance` edge cases
- `wrapTextToLines` word-wrap logic (fits in one line, wraps to multiple, single long word, empty string)
- `filterTranslationUnits` — pending text exclusion, missing/malformed bbox, fallback chain (`finalText → wordsmitheRevision → firstTranslation`), style field reading, multi-unit filtering

`transcreationEngine.test.ts` covers the translation brief builder, unit status transitions, QA severity scoring, and checkpoint idempotency logic.

`agentEngine.test.ts` covers the A2A task lifecycle, branch path resolution, and OTel span emission.

---

## Known Limitations

**Image-based cover pages.** Pages that consist entirely of a raster image (e.g. a designed cover page where the title text is embedded in a JPEG) contain zero selectable text blocks in PyMuPDF. The renderer passes these pages through unchanged. Translating such pages would require OCR + image compositing, which is not yet implemented.

**Dense table cells.** The text-fitting algorithm reduces font size down to 35% of the original to fit translated text into tight bounding boxes. For very dense tables where the Japanese or French translation is significantly longer than the English source, some cells may still appear cramped or have slightly reduced readability.

**Single-process architecture.** The pipeline runs as an async function within the Node.js event loop. Long-running jobs (large PDFs with hundreds of translation units) will occupy the event loop for the duration of the LLM calls. For high-concurrency production use, the pipeline should be extracted to a separate worker process or a dedicated job queue.

**No OCR support.** Scanned PDFs (where all text is embedded as images) are not supported. The extractor will return zero text blocks for such documents.

---

## Cross-Reference Index

This section maps concepts to the files where they are implemented, for quick navigation.

| Concept | File(s) |
|---|---|
| Seven-agent pipeline orchestration | `server/transcreationEngine.ts` lines 645–1400 |
| Agent heartbeat + supervisor | `server/transcreationEngine.ts` lines 94–140, 519–644 |
| Resilient LLM wrapper | `server/transcreationEngine.ts` — `resilientLLM()` |
| Idempotent checkpointing | `server/transcreationEngine.ts` — `commitCheckpoint()`, `hasCheckpoint()` |
| PDF text extraction | `server/pdfExtractor.ts`, `server/extract_pdf.py` |
| Format-preserving PDF rendering | `server/pdfRenderer.ts`, `server/render_pdf.py` |
| CJK font rendering fix | `server/render_pdf.py` — `resolve_font()`, `insert_text()` call with `fontname=` + `fontfile=` |
| Background color sampling | `server/render_pdf.py` — `sample_background_color()` |
| Text fitting algorithm | `server/render_pdf.py` — `compute_fit()`, `wrap_text_to_lines()` |
| S3 file storage | `server/storage.ts` — `storagePut()`, `storageGetSignedUrl()` |
| SSE event streaming | `server/transcreationEngine.ts` — `TranscreationSSEManager` |
| tRPC procedures | `server/routers.ts` |
| Database schema | `drizzle/schema.ts` |
| Shared TypeScript types | `shared/transcreationTypes.ts` |
| Frontend routing | `client/src/App.tsx` |
| Upload page | `client/src/pages/transcreation/UploadPage.tsx` |
| Live job dashboard | `client/src/pages/transcreation/JobPage.tsx` |
| Translation review + download | `client/src/pages/transcreation/ReviewPage.tsx` |
| A2A demo dashboard | `client/src/pages/Dashboard.tsx` |
| Unit tests | `server/pdfPipeline.test.ts`, `server/agentEngine.test.ts`, `server/transcreationEngine.test.ts` |
