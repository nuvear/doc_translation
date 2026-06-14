/**
 * Agent Engine — Core simulation of A2A, AG-UI, A2UI, and OTel protocols
 *
 * Architecture:
 *  - AgentEngine orchestrates the Planner → Research → Writer pipeline
 *  - Each agent emits AG-UI events, A2UI surface updates, and OTel spans
 *  - SSEManager broadcasts all events to connected frontend clients
 */

import { nanoid } from "nanoid";
import { getDb } from "./db";
import { agentRuns, agentTasks, agentEvents, otelSpans } from "../drizzle/schema";
import { eq } from "drizzle-orm";

// ── Types ────────────────────────────────────────────────────────────────────

export type AgentId = "planner-agent" | "research-agent" | "writer-agent";
export type TaskStatus = "submitted" | "working" | "completed" | "failed" | "cancelled";
export type Protocol = "A2A" | "AG-UI" | "A2UI" | "OTel";

export interface AgentCard {
  id: AgentId;
  name: string;
  description: string;
  version: string;
  capabilities: string[];
  skills: { id: string; name: string; description: string }[];
  endpoint: string;
}

export interface StreamEvent {
  protocol: Protocol;
  eventType: string;
  runId: string;
  taskId?: string;
  agentId?: string;
  payload: Record<string, unknown>;
  timestamp: number;
}

// ── Agent Cards (A2A Discovery) ──────────────────────────────────────────────

export const AGENT_CARDS: Record<AgentId, AgentCard> = {
  "planner-agent": {
    id: "planner-agent",
    name: "Planner Agent",
    description: "Decomposes user goals into structured research and writing tasks. Coordinates the multi-agent pipeline.",
    version: "1.0.0",
    capabilities: ["task-decomposition", "pipeline-coordination", "a2a-delegation"],
    skills: [
      { id: "decompose", name: "Decompose Goal", description: "Break a user goal into subtasks" },
      { id: "delegate", name: "Delegate Task", description: "Send tasks to downstream agents via A2A" },
    ],
    endpoint: "/api/agents/planner",
  },
  "research-agent": {
    id: "research-agent",
    name: "Research Agent",
    description: "Searches knowledge bases, retrieves relevant context, and synthesizes findings for the Writer.",
    version: "1.0.0",
    capabilities: ["knowledge-retrieval", "web-search", "context-synthesis"],
    skills: [
      { id: "search-kb", name: "Search Knowledge Base", description: "Query vector database for relevant documents" },
      { id: "synthesize", name: "Synthesize Findings", description: "Combine search results into structured context" },
    ],
    endpoint: "/api/agents/research",
  },
  "writer-agent": {
    id: "writer-agent",
    name: "Writer Agent",
    description: "Produces polished written output from research context. Supports streaming text generation.",
    version: "1.0.0",
    capabilities: ["text-generation", "streaming-output", "artifact-creation"],
    skills: [
      { id: "draft", name: "Draft Content", description: "Generate structured written content" },
      { id: "refine", name: "Refine Output", description: "Polish and format the final artifact" },
    ],
    endpoint: "/api/agents/writer",
  },
};

// ── SSE Manager ──────────────────────────────────────────────────────────────

type SSEClient = {
  id: string;
  res: import("express").Response;
  runId?: string;
};

class SSEManager {
  private clients: Map<string, SSEClient> = new Map();

  addClient(id: string, res: import("express").Response, runId?: string) {
    this.clients.set(id, { id, res, runId });
  }

  removeClient(id: string) {
    this.clients.delete(id);
  }

  broadcast(event: StreamEvent) {
    const data = JSON.stringify(event);
    for (const client of Array.from(this.clients.values())) {
      if (!client.runId || client.runId === event.runId) {
        try {
          client.res.write(`data: ${data}\n\n`);
        } catch {
          this.clients.delete(client.id);
        }
      }
    }
  }

  broadcastAll(events: StreamEvent[]) {
    for (const e of events) this.broadcast(e);
  }

  getClientCount() {
    return this.clients.size;
  }
}

export const sseManager = new SSEManager();

// ── Cancellation Registry ────────────────────────────────────────────────────

const cancelledRuns = new Set<string>();

export function cancelRun(runId: string) {
  cancelledRuns.add(runId);
}

function isCancelled(runId: string) {
  return cancelledRuns.has(runId);
}

// ── Helpers ──────────────────────────────────────────────────────────────────

function sleep(ms: number) {
  return new Promise<void>((resolve) => setTimeout(resolve, ms));
}

function hexId(len = 16) {
  return Array.from({ length: len }, () => Math.floor(Math.random() * 16).toString(16)).join("");
}

async function persistEvent(event: StreamEvent) {
  try {
    const db = await getDb();
    if (!db) return;
    await db.insert(agentEvents).values({
      runId: event.runId,
      taskId: event.taskId,
      agentId: event.agentId,
      protocol: event.protocol,
      eventType: event.eventType,
      payload: event.payload,
      timestamp: event.timestamp,
    });
  } catch {
    // non-blocking
  }
}

function emit(event: StreamEvent) {
  sseManager.broadcast(event);
  persistEvent(event);
}

// ── OTel Span Helpers ────────────────────────────────────────────────────────

async function startSpan(params: {
  runId: string;
  traceId: string;
  agentId: string;
  operationName: string;
  parentSpanId?: string;
  attributes?: Record<string, unknown>;
}): Promise<{ spanId: string; startTimeMs: number }> {
  const spanId = hexId(16);
  const startTimeMs = Date.now();
  try {
    const db = await getDb();
    if (db) {
      await db.insert(otelSpans).values({
        runId: params.runId,
        traceId: params.traceId,
        spanId,
        parentSpanId: params.parentSpanId,
        agentId: params.agentId,
        operationName: params.operationName,
        status: "unset",
        startTimeMs,
        attributes: params.attributes ?? {},
        logs: [],
      });
    }
  } catch { /* non-blocking */ }

  emit({
    protocol: "OTel",
    eventType: "SpanStart",
    runId: params.runId,
    agentId: params.agentId,
    payload: {
      traceId: params.traceId,
      spanId,
      parentSpanId: params.parentSpanId,
      operationName: params.operationName,
      startTimeMs,
      attributes: params.attributes ?? {},
    },
    timestamp: startTimeMs,
  });

  return { spanId, startTimeMs };
}

async function endSpan(params: {
  runId: string;
  traceId: string;
  agentId: string;
  spanId: string;
  startTimeMs: number;
  status: "ok" | "error";
  attributes?: Record<string, unknown>;
  logs?: unknown[];
}) {
  const endTimeMs = Date.now();
  const durationMs = endTimeMs - params.startTimeMs;
  try {
    const db = await getDb();
    if (db) {
      await db
        .update(otelSpans)
        .set({ endTimeMs, durationMs, status: params.status, attributes: params.attributes, logs: params.logs ?? [] })
        .where(eq(otelSpans.spanId, params.spanId));
    }
  } catch { /* non-blocking */ }

  emit({
    protocol: "OTel",
    eventType: "SpanEnd",
    runId: params.runId,
    agentId: params.agentId,
    payload: {
      traceId: params.traceId,
      spanId: params.spanId,
      endTimeMs,
      durationMs,
      status: params.status,
      attributes: params.attributes ?? {},
      logs: params.logs ?? [],
    },
    timestamp: endTimeMs,
  });
}

// ── A2UI Surface Helpers ─────────────────────────────────────────────────────

function emitA2UICreateSurface(runId: string, surfaceId: string, agentId: string) {
  emit({
    protocol: "A2UI",
    eventType: "createSurface",
    runId,
    agentId,
    payload: {
      version: "v0.9",
      createSurface: {
        surfaceId,
        catalogId: "https://agent-protocol-demo/a2ui/catalogs/agent-observability/v1",
      },
    },
    timestamp: Date.now(),
  });
}

function emitA2UIUpdateComponents(runId: string, surfaceId: string, agentId: string, components: unknown[]) {
  emit({
    protocol: "A2UI",
    eventType: "updateComponents",
    runId,
    agentId,
    payload: {
      version: "v0.9",
      updateComponents: { surfaceId, components },
    },
    timestamp: Date.now(),
  });
}

function emitA2UIUpdateDataModel(runId: string, surfaceId: string, agentId: string, path: string, value: unknown) {
  emit({
    protocol: "A2UI",
    eventType: "updateDataModel",
    runId,
    agentId,
    payload: {
      version: "v0.9",
      updateDataModel: { surfaceId, path, value },
    },
    timestamp: Date.now(),
  });
}

function emitA2UIDeleteSurface(runId: string, surfaceId: string, agentId: string) {
  emit({
    protocol: "A2UI",
    eventType: "deleteSurface",
    runId,
    agentId,
    payload: {
      version: "v0.9",
      deleteSurface: { surfaceId },
    },
    timestamp: Date.now(),
  });
}

// ── A2A Task Helpers ─────────────────────────────────────────────────────────

async function createA2ATask(runId: string, agentId: AgentId, a2aPayload: Record<string, unknown>) {
  const taskId = `task-${nanoid(8)}`;
  const db = await getDb();
  if (db) {
    await db.insert(agentTasks).values({
      id: taskId,
      runId,
      agentId,
      status: "submitted",
      a2aPayload,
    });
  }

  emit({
    protocol: "A2A",
    eventType: "TaskCreated",
    runId,
    taskId,
    agentId,
    payload: {
      taskId,
      agentId,
      status: "submitted",
      a2aPayload,
      agentCard: AGENT_CARDS[agentId],
    },
    timestamp: Date.now(),
  });

  return taskId;
}

async function updateA2ATaskStatus(
  runId: string,
  taskId: string,
  agentId: AgentId,
  status: TaskStatus,
  currentStep?: string,
  extra?: Record<string, unknown>
) {
  const db = await getDb();
  if (db) {
    const updates: Record<string, unknown> = { status };
    if (currentStep) updates.currentStep = currentStep;
    if (status === "completed" || status === "failed" || status === "cancelled") {
      updates.completedAt = new Date();
    }
    if (extra?.latencyMs) updates.latencyMs = extra.latencyMs;
    if (extra?.tokenCount) updates.tokenCount = extra.tokenCount;
    if (extra?.artifact) updates.artifact = extra.artifact;
    await db.update(agentTasks).set(updates).where(eq(agentTasks.id, taskId));
  }

  emit({
    protocol: "A2A",
    eventType: "TaskStatusUpdate",
    runId,
    taskId,
    agentId,
    payload: { taskId, agentId, status, currentStep, ...extra },
    timestamp: Date.now(),
  });
}

// ── Agent Simulations ────────────────────────────────────────────────────────

async function runPlannerAgent(runId: string, traceId: string, userGoal: string): Promise<string | null> {
  const agentId: AgentId = "planner-agent";
  const runSpan = await startSpan({ runId, traceId, agentId, operationName: "planner.run", attributes: { goal: userGoal } });

  // AG-UI: RunStarted
  const agRunId = `agui-run-${nanoid(6)}`;
  emit({ protocol: "AG-UI", eventType: "RunStarted", runId, agentId, payload: { threadId: runId, runId: agRunId, agentId }, timestamp: Date.now() });

  // A2A: Create task
  const taskId = await createA2ATask(runId, agentId, {
    messageId: nanoid(),
    role: "user",
    parts: [{ type: "text", text: userGoal }],
    contextId: runId,
  });

  await sleep(400);
  if (isCancelled(runId)) { await updateA2ATaskStatus(runId, taskId, agentId, "cancelled"); return null; }

  // A2A: submitted → working
  await updateA2ATaskStatus(runId, taskId, agentId, "working", "Decomposing user goal into subtasks");
  emit({ protocol: "AG-UI", eventType: "StepStarted", runId, agentId, payload: { stepName: "decompose-goal", taskId }, timestamp: Date.now() });

  // A2UI: Create surface for planner output
  const surfaceId = `surface-planner-${runId}`;
  emitA2UICreateSurface(runId, surfaceId, agentId);
  emitA2UIUpdateComponents(runId, surfaceId, agentId, [
    { id: "header", type: "Text", props: { text: "Planner Agent — Task Decomposition", variant: "heading" } },
    { id: "status-badge", type: "Badge", props: { text: "Working", color: "violet" } },
    { id: "steps-list", type: "List", props: { items: [] } },
  ]);

  const decompositionSpan = await startSpan({ runId, traceId, agentId, operationName: "planner.decompose", parentSpanId: runSpan.spanId });
  emit({ protocol: "OTel", eventType: "Log", runId, agentId, payload: { traceId, spanId: decompositionSpan.spanId, level: "info", message: "Starting goal decomposition", attributes: { goal: userGoal } }, timestamp: Date.now() });

  await sleep(600);
  if (isCancelled(runId)) { await updateA2ATaskStatus(runId, taskId, agentId, "cancelled"); return null; }

  const subtasks = [
    "Identify key research topics from user goal",
    "Retrieve relevant context from knowledge base",
    "Structure findings into writing brief",
    "Generate polished final output",
  ];

  // Stream subtask steps via AG-UI text
  const msgId = nanoid();
  emit({ protocol: "AG-UI", eventType: "TextMessageStart", runId, agentId, payload: { messageId: msgId, role: "assistant" }, timestamp: Date.now() });
  for (const step of subtasks) {
    await sleep(150);
    emit({ protocol: "AG-UI", eventType: "TextMessageContent", runId, agentId, payload: { messageId: msgId, delta: `• ${step}\n` }, timestamp: Date.now() });
    emitA2UIUpdateDataModel(runId, surfaceId, agentId, "/steps", subtasks.slice(0, subtasks.indexOf(step) + 1));
  }
  emit({ protocol: "AG-UI", eventType: "TextMessageEnd", runId, agentId, payload: { messageId: msgId }, timestamp: Date.now() });

  emit({ protocol: "OTel", eventType: "Log", runId, agentId, payload: { traceId, spanId: decompositionSpan.spanId, level: "info", message: `Decomposed into ${subtasks.length} subtasks`, attributes: { subtasks } }, timestamp: Date.now() });
  await endSpan({ runId, traceId, agentId, spanId: decompositionSpan.spanId, startTimeMs: decompositionSpan.startTimeMs, status: "ok", attributes: { subtaskCount: subtasks.length } });

  // AG-UI: ToolCall for delegation
  const toolCallId = nanoid();
  emit({ protocol: "AG-UI", eventType: "ToolCallStart", runId, agentId, payload: { toolCallId, toolCallName: "delegate_to_research", parentMessageId: msgId }, timestamp: Date.now() });
  await sleep(300);
  emit({ protocol: "AG-UI", eventType: "ToolCallArgs", runId, agentId, payload: { toolCallId, delta: JSON.stringify({ target: "research-agent", brief: subtasks.slice(0, 2) }) }, timestamp: Date.now() });
  await sleep(200);
  emit({ protocol: "AG-UI", eventType: "ToolCallEnd", runId, agentId, payload: { toolCallId }, timestamp: Date.now() });

  emit({ protocol: "AG-UI", eventType: "StepFinished", runId, agentId, payload: { stepName: "decompose-goal", taskId }, timestamp: Date.now() });

  const tokenCount = 180 + Math.floor(Math.random() * 60);
  await updateA2ATaskStatus(runId, taskId, agentId, "completed", "Pipeline delegated to Research Agent", {
    latencyMs: Date.now() - runSpan.startTimeMs,
    tokenCount,
    artifact: { type: "task-plan", subtasks },
  });

  emitA2UIUpdateDataModel(runId, surfaceId, agentId, "/status", "completed");
  emitA2UIUpdateComponents(runId, surfaceId, agentId, [
    { id: "status-badge", type: "Badge", props: { text: "Completed", color: "green" } },
  ]);

  await endSpan({ runId, traceId, agentId, spanId: runSpan.spanId, startTimeMs: runSpan.startTimeMs, status: "ok", attributes: { tokenCount, taskId } });
  emit({ protocol: "AG-UI", eventType: "RunFinished", runId, agentId, payload: { threadId: runId, runId: agRunId, result: { subtasks } }, timestamp: Date.now() });

  return taskId;
}

async function runResearchAgent(runId: string, traceId: string, plannerTaskId: string): Promise<string | null> {
  const agentId: AgentId = "research-agent";
  const runSpan = await startSpan({ runId, traceId, agentId, operationName: "research.run", attributes: { plannerTaskId } });

  const agRunId = `agui-run-${nanoid(6)}`;
  emit({ protocol: "AG-UI", eventType: "RunStarted", runId, agentId, payload: { threadId: runId, runId: agRunId, agentId }, timestamp: Date.now() });

  const taskId = await createA2ATask(runId, agentId, {
    messageId: nanoid(),
    role: "user",
    parts: [{ type: "text", text: "Retrieve context for writing brief" }],
    contextId: runId,
    metadata: { delegatedBy: "planner-agent", plannerTaskId },
  });

  await sleep(300);
  if (isCancelled(runId)) { await updateA2ATaskStatus(runId, taskId, agentId, "cancelled"); return null; }

  await updateA2ATaskStatus(runId, taskId, agentId, "working", "Searching vector database");
  emit({ protocol: "AG-UI", eventType: "StepStarted", runId, agentId, payload: { stepName: "search-kb", taskId }, timestamp: Date.now() });

  const surfaceId = `surface-research-${runId}`;
  emitA2UICreateSurface(runId, surfaceId, agentId);
  emitA2UIUpdateComponents(runId, surfaceId, agentId, [
    { id: "header", type: "Text", props: { text: "Research Agent — Knowledge Retrieval", variant: "heading" } },
    { id: "status-badge", type: "Badge", props: { text: "Searching", color: "cyan" } },
    { id: "results-count", type: "Text", props: { text: "0 documents found", variant: "body" } },
    { id: "progress", type: "ProgressBar", props: { value: 0, max: 100 } },
  ]);

  const searchSpan = await startSpan({ runId, traceId, agentId, operationName: "research.search_kb", parentSpanId: runSpan.spanId });
  emit({ protocol: "OTel", eventType: "Log", runId, agentId, payload: { traceId, spanId: searchSpan.spanId, level: "info", message: "Initiating vector database search", attributes: { index: "main-kb" } }, timestamp: Date.now() });

  const searchSteps = [
    { step: "Querying vector index", progress: 20, docs: 0 },
    { step: "Retrieving top-k documents", progress: 45, docs: 12 },
    { step: "Re-ranking by relevance", progress: 70, docs: 8 },
    { step: "Synthesizing findings", progress: 90, docs: 5 },
  ];

  for (const s of searchSteps) {
    await sleep(400);
    if (isCancelled(runId)) { await updateA2ATaskStatus(runId, taskId, agentId, "cancelled"); return null; }
    await updateA2ATaskStatus(runId, taskId, agentId, "working", s.step);
    emitA2UIUpdateDataModel(runId, surfaceId, agentId, "/", { progress: s.progress, docs: s.docs, step: s.step });
    emitA2UIUpdateComponents(runId, surfaceId, agentId, [
      { id: "progress", type: "ProgressBar", props: { value: s.progress, max: 100 } },
      { id: "results-count", type: "Text", props: { text: `${s.docs} documents found`, variant: "body" } },
    ]);
  }

  emit({ protocol: "OTel", eventType: "Log", runId, agentId, payload: { traceId, spanId: searchSpan.spanId, level: "info", message: "Search complete: 5 documents retrieved", attributes: { docsRetrieved: 5, confidence: 0.92 } }, timestamp: Date.now() });
  await endSpan({ runId, traceId, agentId, spanId: searchSpan.spanId, startTimeMs: searchSpan.startTimeMs, status: "ok", attributes: { docsRetrieved: 5 } });
  emit({ protocol: "AG-UI", eventType: "StepFinished", runId, agentId, payload: { stepName: "search-kb", taskId }, timestamp: Date.now() });

  emit({ protocol: "AG-UI", eventType: "StepStarted", runId, agentId, payload: { stepName: "synthesize", taskId }, timestamp: Date.now() });
  const synthesisSpan = await startSpan({ runId, traceId, agentId, operationName: "research.synthesize", parentSpanId: runSpan.spanId });

  const msgId = nanoid();
  const findings = [
    "Found 5 highly relevant documents from knowledge base.",
    "Key themes: protocol design, agent coordination, streaming architectures.",
    "Synthesized context ready for Writer Agent.",
  ];
  emit({ protocol: "AG-UI", eventType: "TextMessageStart", runId, agentId, payload: { messageId: msgId, role: "assistant" }, timestamp: Date.now() });
  for (const f of findings) {
    await sleep(200);
    emit({ protocol: "AG-UI", eventType: "TextMessageContent", runId, agentId, payload: { messageId: msgId, delta: f + " " }, timestamp: Date.now() });
  }
  emit({ protocol: "AG-UI", eventType: "TextMessageEnd", runId, agentId, payload: { messageId: msgId }, timestamp: Date.now() });

  await endSpan({ runId, traceId, agentId, spanId: synthesisSpan.spanId, startTimeMs: synthesisSpan.startTimeMs, status: "ok", attributes: { findingsCount: findings.length } });
  emit({ protocol: "AG-UI", eventType: "StepFinished", runId, agentId, payload: { stepName: "synthesize", taskId }, timestamp: Date.now() });

  const tokenCount = 320 + Math.floor(Math.random() * 80);
  const researchContext = { themes: ["protocol design", "agent coordination", "streaming"], docsUsed: 5, confidence: 0.92 };

  await updateA2ATaskStatus(runId, taskId, agentId, "completed", "Research complete — context ready for Writer", {
    latencyMs: Date.now() - runSpan.startTimeMs,
    tokenCount,
    artifact: { type: "research-context", ...researchContext },
  });

  emitA2UIUpdateDataModel(runId, surfaceId, agentId, "/status", "completed");
  emitA2UIUpdateComponents(runId, surfaceId, agentId, [
    { id: "status-badge", type: "Badge", props: { text: "Completed", color: "green" } },
  ]);

  await endSpan({ runId, traceId, agentId, spanId: runSpan.spanId, startTimeMs: runSpan.startTimeMs, status: "ok", attributes: { tokenCount, taskId } });
  emit({ protocol: "AG-UI", eventType: "RunFinished", runId, agentId, payload: { threadId: runId, runId: agRunId, result: researchContext }, timestamp: Date.now() });

  return taskId;
}

async function runWriterAgent(runId: string, traceId: string, researchTaskId: string): Promise<string | null> {
  const agentId: AgentId = "writer-agent";
  const runSpan = await startSpan({ runId, traceId, agentId, operationName: "writer.run", attributes: { researchTaskId } });

  const agRunId = `agui-run-${nanoid(6)}`;
  emit({ protocol: "AG-UI", eventType: "RunStarted", runId, agentId, payload: { threadId: runId, runId: agRunId, agentId }, timestamp: Date.now() });

  const taskId = await createA2ATask(runId, agentId, {
    messageId: nanoid(),
    role: "user",
    parts: [{ type: "text", text: "Generate polished written output from research context" }],
    contextId: runId,
    metadata: { delegatedBy: "research-agent", researchTaskId },
  });

  await sleep(300);
  if (isCancelled(runId)) { await updateA2ATaskStatus(runId, taskId, agentId, "cancelled"); return null; }

  await updateA2ATaskStatus(runId, taskId, agentId, "working", "Drafting content from research context");
  emit({ protocol: "AG-UI", eventType: "StepStarted", runId, agentId, payload: { stepName: "draft-content", taskId }, timestamp: Date.now() });

  const surfaceId = `surface-writer-${runId}`;
  emitA2UICreateSurface(runId, surfaceId, agentId);
  emitA2UIUpdateComponents(runId, surfaceId, agentId, [
    { id: "header", type: "Text", props: { text: "Writer Agent — Content Generation", variant: "heading" } },
    { id: "status-badge", type: "Badge", props: { text: "Drafting", color: "amber" } },
    { id: "word-count", type: "Text", props: { text: "0 words", variant: "caption" } },
    { id: "output-preview", type: "TextArea", props: { value: "", placeholder: "Generating content..." } },
  ]);

  const draftSpan = await startSpan({ runId, traceId, agentId, operationName: "writer.draft", parentSpanId: runSpan.spanId });
  emit({ protocol: "OTel", eventType: "Log", runId, agentId, payload: { traceId, spanId: draftSpan.spanId, level: "info", message: "Starting content generation from research context", attributes: { contextChunks: 3 } }, timestamp: Date.now() });

  const articleChunks = [
    "# Multi-Agent Protocol Architecture\n\n",
    "Modern agentic systems require robust communication protocols to coordinate effectively. ",
    "The A2A (Agent-to-Agent) protocol provides a standardized task lifecycle — from **submitted** through **working** to **completed** — enabling agents to delegate work reliably.\n\n",
    "## AG-UI Event Streaming\n\n",
    "The AG-UI protocol bridges the gap between agent backends and user interfaces through a rich event model. ",
    "Events like `RunStarted`, `StepStarted`, and `TextMessageContent` give frontends real-time visibility into agent execution.\n\n",
    "## A2UI Declarative Surfaces\n\n",
    "A2UI enables agents to describe UI components declaratively. Rather than emitting HTML, agents emit JSON surface definitions that clients render natively.\n\n",
    "## OpenTelemetry Observability\n\n",
    "Every agent operation is instrumented with OTel spans, providing distributed tracing, latency metrics, and structured logs across the entire pipeline.",
  ];

  const msgId = nanoid();
  emit({ protocol: "AG-UI", eventType: "TextMessageStart", runId, agentId, payload: { messageId: msgId, role: "assistant" }, timestamp: Date.now() });

  let wordCount = 0;
  let fullText = "";
  for (const chunk of articleChunks) {
    await sleep(180);
    if (isCancelled(runId)) {
      emit({ protocol: "AG-UI", eventType: "TextMessageEnd", runId, agentId, payload: { messageId: msgId }, timestamp: Date.now() });
      await updateA2ATaskStatus(runId, taskId, agentId, "cancelled");
      return null;
    }
    emit({ protocol: "AG-UI", eventType: "TextMessageContent", runId, agentId, payload: { messageId: msgId, delta: chunk }, timestamp: Date.now() });
    fullText += chunk;
    wordCount += chunk.split(/\s+/).filter(Boolean).length;
    emitA2UIUpdateDataModel(runId, surfaceId, agentId, "/", { wordCount, preview: fullText.slice(0, 200) });
    emitA2UIUpdateComponents(runId, surfaceId, agentId, [
      { id: "word-count", type: "Text", props: { text: `${wordCount} words`, variant: "caption" } },
    ]);
  }
  emit({ protocol: "AG-UI", eventType: "TextMessageEnd", runId, agentId, payload: { messageId: msgId }, timestamp: Date.now() });

  await endSpan({ runId, traceId, agentId, spanId: draftSpan.spanId, startTimeMs: draftSpan.startTimeMs, status: "ok", attributes: { wordCount } });
  emit({ protocol: "AG-UI", eventType: "StepFinished", runId, agentId, payload: { stepName: "draft-content", taskId }, timestamp: Date.now() });

  // Refine step
  emit({ protocol: "AG-UI", eventType: "StepStarted", runId, agentId, payload: { stepName: "refine-output", taskId }, timestamp: Date.now() });
  await updateA2ATaskStatus(runId, taskId, agentId, "working", "Refining and formatting final output");
  const refineSpan = await startSpan({ runId, traceId, agentId, operationName: "writer.refine", parentSpanId: runSpan.spanId });
  await sleep(500);
  await endSpan({ runId, traceId, agentId, spanId: refineSpan.spanId, startTimeMs: refineSpan.startTimeMs, status: "ok", attributes: { wordCount } });
  emit({ protocol: "AG-UI", eventType: "StepFinished", runId, agentId, payload: { stepName: "refine-output", taskId }, timestamp: Date.now() });

  const tokenCount = 520 + Math.floor(Math.random() * 120);
  await updateA2ATaskStatus(runId, taskId, agentId, "completed", "Article generated successfully", {
    latencyMs: Date.now() - runSpan.startTimeMs,
    tokenCount,
    artifact: { type: "article", wordCount, content: fullText },
  });

  emitA2UIUpdateDataModel(runId, surfaceId, agentId, "/status", "completed");
  emitA2UIUpdateComponents(runId, surfaceId, agentId, [
    { id: "status-badge", type: "Badge", props: { text: "Completed", color: "green" } },
  ]);

  await endSpan({ runId, traceId, agentId, spanId: runSpan.spanId, startTimeMs: runSpan.startTimeMs, status: "ok", attributes: { tokenCount, wordCount, taskId } });
  emit({ protocol: "AG-UI", eventType: "RunFinished", runId, agentId, payload: { threadId: runId, runId: agRunId, result: { wordCount, content: fullText } }, timestamp: Date.now() });

  return taskId;
}

// ── Main Pipeline Orchestrator ───────────────────────────────────────────────

export async function startAgentPipeline(userGoal: string): Promise<string> {
  const runId = `run-${nanoid(8)}`;
  const traceId = hexId(32);

  // Persist run
  const db = await getDb();
  if (db) {
    await db.insert(agentRuns).values({
      id: runId,
      status: "submitted",
      traceId,
      metadata: { userGoal },
    });
  }

  // Emit run-level A2A event
  emit({
    protocol: "A2A",
    eventType: "RunCreated",
    runId,
    payload: { runId, traceId, userGoal, pipeline: ["planner-agent", "research-agent", "writer-agent"] },
    timestamp: Date.now(),
  });

  // Run pipeline asynchronously
  (async () => {
    try {
      if (db) await db.update(agentRuns).set({ status: "working" }).where(eq(agentRuns.id, runId));

      const plannerTaskId = await runPlannerAgent(runId, traceId, userGoal);
      if (!plannerTaskId || isCancelled(runId)) {
        if (db) await db.update(agentRuns).set({ status: "cancelled", completedAt: new Date() }).where(eq(agentRuns.id, runId));
        emit({ protocol: "A2A", eventType: "RunCancelled", runId, payload: { runId, cancelledAt: Date.now() }, timestamp: Date.now() });
        cancelledRuns.delete(runId);
        return;
      }

      const researchTaskId = await runResearchAgent(runId, traceId, plannerTaskId);
      if (!researchTaskId || isCancelled(runId)) {
        if (db) await db.update(agentRuns).set({ status: "cancelled", completedAt: new Date() }).where(eq(agentRuns.id, runId));
        emit({ protocol: "A2A", eventType: "RunCancelled", runId, payload: { runId, cancelledAt: Date.now() }, timestamp: Date.now() });
        cancelledRuns.delete(runId);
        return;
      }

      await runWriterAgent(runId, traceId, researchTaskId);

      if (isCancelled(runId)) {
        if (db) await db.update(agentRuns).set({ status: "cancelled", completedAt: new Date() }).where(eq(agentRuns.id, runId));
        emit({ protocol: "A2A", eventType: "RunCancelled", runId, payload: { runId, cancelledAt: Date.now() }, timestamp: Date.now() });
        cancelledRuns.delete(runId);
        return;
      }

      // Compute totals
      const tasks = db ? await db.select().from(agentTasks).where(eq(agentTasks.runId, runId)) : [];
      const totalTokens = tasks.reduce((s, t) => s + (t.tokenCount ?? 0), 0);
      if (db) await db.update(agentRuns).set({ status: "completed", completedAt: new Date(), totalTokens }).where(eq(agentRuns.id, runId));

      emit({
        protocol: "A2A",
        eventType: "RunCompleted",
        runId,
        payload: { runId, traceId, totalTokens, completedAt: Date.now() },
        timestamp: Date.now(),
      });

      // Clean up A2UI surfaces after a delay
      setTimeout(() => {
        for (const agent of ["planner", "research", "writer"] as const) {
          emitA2UIDeleteSurface(runId, `surface-${agent}-${runId}`, `${agent}-agent` as AgentId);
        }
      }, 8000);

    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      if (db) await db.update(agentRuns).set({ status: "failed", completedAt: new Date(), errorMessage: msg }).where(eq(agentRuns.id, runId));
      emit({ protocol: "AG-UI", eventType: "RunError", runId, payload: { message: msg }, timestamp: Date.now() });
      emit({ protocol: "A2A", eventType: "RunFailed", runId, payload: { runId, error: msg }, timestamp: Date.now() });
    }
  })();

  return runId;
}
