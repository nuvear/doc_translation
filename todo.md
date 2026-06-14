# Agent Protocol Demo — TODO

## Phase 2: Architecture & Design System
- [x] Create todo.md
- [x] Design system: dark theme, color palette, typography (Inter + JetBrains Mono)
- [x] Protocol color tokens: A2A=violet, AG-UI=cyan, A2UI=amber, OTel=emerald

## Phase 3: Database Schema & Backend Agent Engine
- [x] DB schema: agent_runs, agent_tasks, agent_events, otel_spans tables
- [x] A2A agent engine: Planner, Research, Writer agents with AgentCard metadata
- [x] A2A task lifecycle: submitted → working → completed/failed state machine
- [x] A2A task cancellation support
- [x] SSE endpoint: /api/sse/stream for AG-UI event transport
- [x] tRPC procedures: startRun, cancelRun, getRunHistory, getAgentCards

## Phase 4: AG-UI, A2UI, OTel Simulation
- [x] AG-UI event emitter: RunStarted, StepStarted/Finished, TextMessageStart/Content/End, ToolCallStart/End, RunFinished/RunError
- [x] A2UI surface message system: createSurface, updateComponents, updateDataModel, deleteSurface
- [x] OTel trace/span simulation: traceId, spanId, parentSpanId, latency, status
- [x] OTel metrics: token counts, error rates, latency histograms
- [x] OTel logs: structured log entries per agent step

## Phase 5: Frontend Dashboard Core
- [x] Dark theme design system in index.css
- [x] Agent status cards: Planner, Research, Writer with heartbeat indicators
- [x] Live heartbeat dot animation (working/idle/failed states)
- [x] Task flow visualization: Planner → Research → Writer pipeline graph
- [x] Active task info panel: task ID, current stage, flow progress

## Phase 6: Protocol Panels
- [x] AG-UI event timeline: color-coded, scrolling, real-time event log
- [x] Protocol layer switcher: highlights active protocol per event
- [x] A2UI surface renderer: interprets createSurface/updateComponents/updateDataModel/deleteSurface
- [x] A2UI dynamic widget rendering: cards, lists, status badges, progress bars
- [x] OTel observability panel: trace waterfall, span timeline, metrics charts
- [x] OTel metrics: latency chart, token count, error rate per agent

## Phase 7: Interactive Controls & Polish
- [x] "Start New Run" button triggering full Planner → Research → Writer pipeline
- [x] "Cancel Run" button for in-flight task cancellation
- [x] Collapsible JSON inspector for A2A message payloads
- [x] Protocol layer switcher with color-coded labels (A2A/AG-UI/A2UI/OTel)
- [x] Smooth animations: heartbeat pulse, event stream scroll, status transitions
- [x] Loading/empty/error states for all panels

## Phase 8: Testing & Delivery
- [x] Vitest: agent engine state machine tests (16 tests passing)
- [x] Vitest: SSE event emission tests
- [x] Vitest: A2UI message structure tests
- [x] Final screenshot verification
- [x] Checkpoint and delivery

## Dynamic Workflow Enhancement

### Phase 1: Architecture
- [x] Read reference document and define dynamic workflow architecture
- [x] Plan branch paths: simple-answer, needs-research, low-confidence, needs-approval, risky-output
- [x] Define new agent roles: Verifier Agent, Compliance Agent
- [x] Define new A2A event types: BranchDecision, WorkflowMutation, HumanInputRequired, HumanInputReceived, LoopIteration

### Phase 2: Backend — Dynamic Planner & New Agents
- [x] Planner branch-decision engine: classify goal at runtime into one of 5 paths
- [x] Add Verifier Agent: checks research confidence, triggers loop-back if low
- [x] Add Compliance Agent: scans Writer output for risk, triggers retry if flagged
- [x] Human-in-the-loop: pause run on HumanInputRequired, resume on tRPC humanInput mutation
- [x] MCP-style tool call simulation: Planner calls web_search and vector_search tools before deciding
- [x] Emit BranchDecision A2A events with chosen path and reasoning
- [x] Emit WorkflowMutation A2A events when graph shape changes at runtime
- [x] Loop/retry counter in run state

### Phase 3: AG-UI & A2UI Updates
- [x] AG-UI: emit BranchDecision custom event with branch name and confidence score
- [x] AG-UI: emit HumanInputRequired event that pauses the stream
- [x] A2UI: render dynamic workflow graph surface showing live node/edge state
- [x] A2UI: render approval form surface on human-in-the-loop pause
- [x] A2UI: update graph surface when new agents are added at runtime

### Phase 4: OTel Updates
- [x] Add branch_decision attribute to Planner root span
- [x] Add loop_iteration counter to Verifier and Writer spans
- [x] Add retry_reason attribute on re-triggered spans
- [x] Show variable-path trace in waterfall (different spans per run)

### Phase 5: Frontend
- [x] Dynamic workflow graph panel: nodes = agents, edges = A2A calls, highlighted active node
- [x] Branch decision badge on Planner card showing chosen path
- [x] Approval widget rendered from A2UI surface (approve/reject buttons)
- [x] Loop/retry badge on agent cards showing iteration count
- [x] Workflow path selector in Demo Controls: let user force a specific branch for demo purposes

### Phase 6: Testing & Delivery
- [x] Vitest: branch decision logic unit tests
- [x] Vitest: human-in-the-loop pause/resume state tests
- [x] Final screenshot and checkpoint

## Document Transcreation System

### Phase 1: Architecture & Database
- [x] Extend drizzle/schema.ts with transcreation tables (jobs, document_maps, translation_units, qa_issues, job_events, job_spans)
- [x] Generate and apply Drizzle migration SQL

### Phase 2: Backend Agent Engine
- [x] Write shared/transcreationTypes.ts (all types, AGENT_META, BRANCH_META, MCP tool types)
- [x] Write server/transcreationEngine.ts (SSEManager, 7 agents, MCP tool layer, dynamic workflow)
- [x] Write server/transcreationDb.ts (query helpers)

### Phase 3: tRPC Router & File Upload
- [x] Add /api/upload multipart endpoint (S3 storage)
- [x] Add transcreation router procedures (startJob, cancelJob, resolveHumanInput, getJob, getJobEvents, getJobSpans, getJobTranslationUnits, getJobQAIssues)
- [x] Register /api/sse/transcreation SSE route

### Phase 4: Frontend Hooks & Design System
- [x] Update index.css with transcreation design tokens
- [x] Write useJobStream.ts (SSE hook)
- [x] Write useJobState.ts (state derivation hook)

### Phase 5: Frontend — Upload & Dashboard
- [x] Write Upload.tsx (drag-and-drop, language pair, tone/style/audience/domain)
- [x] Write AgentMeshPanel (7 agents, heartbeat, pipeline graph)
- [x] Write JobProgressPanel (page-level progress, branch indicator)
- [x] Write EventTimeline (color-coded protocol events, JSON inspector)
- [x] Write JobDashboard.tsx (main job view)

### Phase 6: Frontend — Review, OTel & Download
- [x] Write BilingualReviewPanel (side-by-side segment editor)
- [x] Write QAIssuePanel (severity badges, fix suggestions)
- [x] Write A2UISurfacePanel (dynamic surfaces)
- [x] Write OtelPanel (trace waterfall, metrics, logs)
- [x] Write JobReview.tsx (review + download page)
- [x] Update App.tsx with all routes

### Phase 7: Tests, Polish & Checkpoint
- [x] Write server/transcreationEngine.test.ts (30+ tests)
- [x] Run pnpm test — all pass
- [x] Final TypeScript check — 0 errors
- [x] Screenshot verification
- [x] webdev_save_checkpoint

## Self-Healing Workflow Enhancement

### Bug Fixes (Immediate)
- [ ] Diagnose exact blocking point in orchestrator (stuck at 100% idle)
- [ ] Fix file upload → S3 → engine handoff (ensure fileKey is passed through correctly)
- [ ] Add watchdog timer that kills stuck jobs after 2 minutes and emits RunError
- [ ] Fix SSE client leak: ensure SSE connections are cleaned up on disconnect

### Recovery Supervisor Agent
- [ ] Add RecoverySupervisor class to transcreationEngine.ts
- [ ] Implement heartbeat monitoring: track last-seen timestamp per agent
- [ ] Implement stuck-task detector: A2A task remains WORKING beyond timeout threshold
- [ ] Implement failure classifier: retryable / needs-human / terminal
- [ ] Implement retry policy engine: exponential backoff with jitter, max 3 attempts
- [ ] Implement circuit breaker per agent: mark degraded after 3 consecutive failures
- [ ] Add recovery_history to job_events table

### Checkpointing & Idempotency
- [ ] Add step_checkpoints table (jobId, pageId, regionId, step, status, inputHash, outputArtifact)
- [ ] Add idempotency key generation per step
- [ ] Make every agent step check checkpoint before running (skip if already COMMITTED)
- [ ] Persist checkpoint after every step completion
- [ ] Implement rollback: restore last COMMITTED checkpoint on failure

### Recovery State Machine
- [ ] Add internal workflow states: PENDING, WORKING, VERIFYING, COMMITTED, RECOVERING, FAILED_RETRYABLE, FAILED_NEEDS_HUMAN, FAILED_TERMINAL
- [ ] Map internal states to A2A task states in metadata
- [ ] Emit A2A metadata with workflowState, recoveryAttempt, recoveryReason on every transition

### Recovery Playbooks
- [ ] Intake/PDF: fallback to OCR pipeline if text extraction empty/incoherent
- [ ] Translation: retry with same idempotency key on LLM timeout; fallback model on repeated failure
- [ ] QA: retranslate only affected region on local semantic drift
- [ ] Wordsmith: rollback to translation version if over-edited
- [ ] Layout fitting: ask Wordsmith for shorter alternatives on overflow
- [ ] Renderer: font fallback on missing glyphs; rerender only failed pages

### Verification Gates
- [ ] Translation gate: preserve numbers, named entities, glossary terms
- [ ] Wordsmith gate: shorter text still preserves meaning and tone
- [ ] Layout gate: text fits bounding box, no overlap
- [ ] Render gate: page count matches source

### OTel Self-Healing Metrics
- [ ] Emit recovery_attempt_count per step
- [ ] Emit task_stuck_seconds when task exceeds threshold
- [ ] Emit recovery_success_rate per job

### Frontend Recovery UX
- [ ] Add recovery status banner in JobPage (shows current recovery action)
- [ ] Add per-region recovery state in A2UI surface (status: recovering, reason, attempt)
- [ ] Add human escalation surface: overflow resolution options
- [ ] Add AG-UI state snapshot on SSE reconnect (resync from DB events)
- [ ] Add progress polling fallback (refetchInterval: 3000 on getJob query)

### Testing
- [ ] Add vitest tests for RecoverySupervisor
- [ ] Add vitest tests for checkpoint idempotency
- [ ] Add vitest tests for retry policy engine
- [ ] Test with sample PDF (SME AI Readiness Playbook, 17 pages, EN→JA)

## Self-Healing Phase 7 (Completed)

### Backend Self-Healing Engine
- [x] Extend drizzle/schema.ts with job_checkpoints and recovery_history tables
- [x] Apply migration SQL for new tables
- [x] Rewrite transcreationEngine.ts with RecoverySupervisor class
- [x] Add per-LLM timeout wrapper (30s) via withTimeout()
- [x] Add exponential backoff retry (max 3 attempts) via resilientLLM()
- [x] Add heartbeat emitter (every 5s during active LLM calls) via startHeartbeat()
- [x] Add idempotency keys and checkpoint persistence via commitCheckpoint()
- [x] Emit AgentHeartbeat (AG-UI), RecoveryStarted (AG-UI), RecoverySucceeded (AG-UI), RecoveryEscalated (AG-UI), AgentStalled (AG-UI), AgentRecovered (AG-UI) events
- [x] Persist recovery history to recovery_history table

### Frontend Self-Healing UI
- [x] Fix event protocol mismatch: recovery events moved from MCP case to AG-UI case in useJobState.ts
- [x] Handle RecoverySucceeded and RecoveryEscalated event names (in addition to RecoveryCompleted)
- [x] Handle AgentRecovered event to clear stalled state
- [x] Write RecoveryBanner.tsx component (per-agent recovery status + stall warning)
- [x] Write RecoveryHistoryPanel component (full recovery event log with outcome icons)
- [x] Wire RecoveryBanner into AgentCard in JobPage (shows below progress bar when recovering/stalled)
- [x] Add Recovery tab to left sidebar (4th tab with ShieldAlert icon + count badge)
- [x] Wire RecoveryHistoryPanel into Recovery tab
- [x] Add stalled-agent amber pulse indicator in pipeline flow visualization
- [x] Add recovery orange pulse indicator in pipeline flow visualization
- [x] Add stalled-agent count badge in page header
- [x] 0 TypeScript errors confirmed
- [x] 58 tests passing (31 agentEngine + 26 transcreationEngine + 1 auth)

## Production Refactor (Phase 8 — Completed)
### Root Cause Analysis
- [x] Confirmed page 1 cover is a full-page raster image — zero selectable text blocks, cannot be translated by overlay approach
- [x] Confirmed previous job had only 47/290 units translated due to fileKey bug (source.pdf fallback instead of hashed S3 key)
- [x] New job yMsKLY1e9nBxIPBe completed 290/290 units across pages 2–17

### render_pdf.py Improvements
- [x] Fixed font cache return type (dict[str, tuple] instead of dict[str, fitz.Font])
- [x] Added compute_fit() helper: unified text-fitting logic with tighter 1.2 line-height ratio
- [x] Increased max font size reduction from 30% to 35% for dense table cells
- [x] Added consistent 3pt horizontal / 2pt vertical padding for all text blocks
- [x] Fixed insert_text() to use fontname="helv" fallback when no font_path (avoids None fontfile crash)
- [x] Removed unused rgb_to_int() helper

### pdfRenderer.ts Improvements
- [x] Added known-limitation comment for image-only pages (cover pages)
- [x] runPython() now returns { stderr } and logs all render_pdf.py diagnostics
- [x] Increased Python subprocess timeout from 120s to 180s for large PDFs
- [x] Added output file size sanity check (< 1KB → error)

### Cleanup
- [x] Removed diagnostic/one-off scripts: diagExtract.ts, downloadOutput.ts, downloadPrev.ts, getOutputUrl.ts, testLLM.ts, testTranslation.ts

### Tests
- [x] Added server/pdfPipeline.test.ts with 21 tests covering:
  - hexToRgb color conversion
  - colorDistance edge cases
  - wrapTextToLines word-wrap logic
  - filterTranslationUnits: pending text, missing bbox, fallback chain, style fields
- [x] All 79 tests passing (21 pdfPipeline + 31 agentEngine + 26 transcreationEngine + 1 auth)
