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
