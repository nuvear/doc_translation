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
