/**
 * Agent Engine — Dynamic Workflow Edition
 *
 * Architecture:
 *  - Planner evaluates the user goal at runtime and selects one of 5 branch paths
 *  - Each branch activates different agents: Verifier, Compliance, Research, Writer
 *  - Human-in-the-loop: workflow pauses when approval is needed, resumes on user action
 *  - All decisions are emitted as A2A BranchDecision events and recorded in OTel spans
 *  - AG-UI streams all events; A2UI renders dynamic surfaces including approval forms
 *
 * Branch paths:
 *  1. simple_answer   — Planner answers directly, no downstream agents
 *  2. needs_research  — Planner → Research → Writer (standard path)
 *  3. low_confidence  — Planner → Research → Verifier → Writer (loop if confidence low)
 *  4. needs_approval  — Planner → Research → [HUMAN GATE] → Writer
 *  5. risky_output    — Planner → Research → Writer → Compliance → (retry if flagged)
 */

import { nanoid } from "nanoid";
import { getDb } from "./db";
import { agentRuns, agentTasks, agentEvents, otelSpans } from "../drizzle/schema";
import { eq } from "drizzle-orm";

// ── Types ────────────────────────────────────────────────────────────────────

export type AgentId =
  | "planner-agent"
  | "research-agent"
  | "writer-agent"
  | "verifier-agent"
  | "compliance-agent";

export type TaskStatus = "submitted" | "working" | "completed" | "failed" | "cancelled";
export type Protocol = "A2A" | "AG-UI" | "A2UI" | "OTel";

export type BranchPath =
  | "simple_answer"
  | "needs_research"
  | "low_confidence"
  | "needs_approval"
  | "risky_output";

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

export interface WorkflowNode {
  id: AgentId | "human-gate";
  label: string;
  status: "pending" | "active" | "completed" | "skipped" | "failed" | "waiting";
  loopCount?: number;
}

export interface WorkflowEdge {
  from: string;
  to: string;
  label?: string;
  active?: boolean;
  conditional?: boolean;
}

export interface WorkflowGraph {
  nodes: WorkflowNode[];
  edges: WorkflowEdge[];
  activePath: BranchPath;
}

// ── Agent Cards ───────────────────────────────────────────────────────────────

export const AGENT_CARDS: Record<AgentId, AgentCard> = {
  "planner-agent": {
    id: "planner-agent",
    name: "Planner",
    description: "Evaluates user goals at runtime and selects the optimal workflow branch. Coordinates the dynamic multi-agent pipeline.",
    version: "2.0.0",
    capabilities: ["goal-classification", "branch-decision", "pipeline-coordination", "a2a-delegation", "mcp-tool-use"],
    skills: [
      { id: "classify", name: "Classify Goal", description: "Determine complexity and required branch path" },
      { id: "tool-call", name: "MCP Tool Call", description: "Invoke web_search and vector_search tools" },
      { id: "delegate", name: "Delegate Task", description: "Send tasks to downstream agents via A2A" },
    ],
    endpoint: "/api/agents/planner",
  },
  "research-agent": {
    id: "research-agent",
    name: "Research",
    description: "Searches knowledge bases, retrieves relevant context, and synthesizes findings. Returns a confidence score.",
    version: "2.0.0",
    capabilities: ["knowledge-retrieval", "web-search", "context-synthesis", "confidence-scoring"],
    skills: [
      { id: "search-kb", name: "Search Knowledge Base", description: "Query vector database for relevant documents" },
      { id: "synthesize", name: "Synthesize Findings", description: "Combine results into structured context with confidence score" },
    ],
    endpoint: "/api/agents/research",
  },
  "writer-agent": {
    id: "writer-agent",
    name: "Writer",
    description: "Produces polished written output from research context. Supports streaming text generation and retry on compliance failure.",
    version: "2.0.0",
    capabilities: ["text-generation", "streaming-output", "artifact-creation", "retry-on-flag"],
    skills: [
      { id: "draft", name: "Draft Content", description: "Generate structured written content" },
      { id: "refine", name: "Refine Output", description: "Polish and format the final artifact" },
    ],
    endpoint: "/api/agents/writer",
  },
  "verifier-agent": {
    id: "verifier-agent",
    name: "Verifier",
    description: "Checks research confidence and factual consistency. Triggers a loop-back to Research if confidence is below threshold.",
    version: "2.0.0",
    capabilities: ["confidence-check", "fact-verification", "loop-trigger"],
    skills: [
      { id: "verify-confidence", name: "Verify Confidence", description: "Score research output and decide pass/loop" },
      { id: "cross-check", name: "Cross-Check Facts", description: "Validate key claims against known sources" },
    ],
    endpoint: "/api/agents/verifier",
  },
  "compliance-agent": {
    id: "compliance-agent",
    name: "Compliance",
    description: "Scans Writer output for risk, bias, or policy violations. Returns pass or retry-with-guidance.",
    version: "2.0.0",
    capabilities: ["risk-scanning", "policy-check", "retry-signal"],
    skills: [
      { id: "scan-risk", name: "Scan for Risk", description: "Detect sensitive content or policy violations" },
      { id: "emit-guidance", name: "Emit Guidance", description: "Return remediation instructions to Writer" },
    ],
    endpoint: "/api/agents/compliance",
  },
};

// ── SSE Manager ───────────────────────────────────────────────────────────────

type SSEClient = { id: string; res: import("express").Response; runId?: string };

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

  getClientCount() { return this.clients.size; }
}

export const sseManager = new SSEManager();

// ── Cancellation & Human-in-the-loop Registry ─────────────────────────────────

const cancelledRuns = new Set<string>();
const humanInputResolvers = new Map<string, (approved: boolean, note?: string) => void>();

export function cancelRun(runId: string) { cancelledRuns.add(runId); }
function isCancelled(runId: string) { return cancelledRuns.has(runId); }

export function resolveHumanInput(runId: string, approved: boolean, note?: string) {
  const resolver = humanInputResolvers.get(runId);
  if (resolver) {
    resolver(approved, note);
    humanInputResolvers.delete(runId);
  }
}

function waitForHumanInput(runId: string): Promise<{ approved: boolean; note?: string }> {
  return new Promise((resolve) => {
    humanInputResolvers.set(runId, (approved, note) => resolve({ approved, note }));
    // Auto-timeout after 5 minutes
    setTimeout(() => {
      if (humanInputResolvers.has(runId)) {
        humanInputResolvers.delete(runId);
        resolve({ approved: true, note: "Auto-approved after timeout" });
      }
    }, 5 * 60 * 1000);
  });
}

// ── Helpers ───────────────────────────────────────────────────────────────────

function sleep(ms: number) { return new Promise<void>((r) => setTimeout(r, ms)); }
function hexId(len = 16) { return Array.from({ length: len }, () => Math.floor(Math.random() * 16).toString(16)).join(""); }

async function persistEvent(event: StreamEvent) {
  try {
    const db = await getDb();
    if (!db) return;
    await db.insert(agentEvents).values({
      runId: event.runId, taskId: event.taskId, agentId: event.agentId,
      protocol: event.protocol, eventType: event.eventType,
      payload: event.payload, timestamp: event.timestamp,
    });
  } catch { /* non-blocking */ }
}

function emit(event: StreamEvent) {
  sseManager.broadcast(event);
  persistEvent(event);
}

// ── OTel Helpers ──────────────────────────────────────────────────────────────

async function startSpan(params: {
  runId: string; traceId: string; agentId: string; operationName: string;
  parentSpanId?: string; attributes?: Record<string, unknown>;
}): Promise<{ spanId: string; startTimeMs: number }> {
  const spanId = hexId(16);
  const startTimeMs = Date.now();
  try {
    const db = await getDb();
    if (db) {
      await db.insert(otelSpans).values({
        runId: params.runId, traceId: params.traceId, spanId,
        parentSpanId: params.parentSpanId, agentId: params.agentId,
        operationName: params.operationName, status: "unset",
        startTimeMs, attributes: params.attributes ?? {}, logs: [],
      });
    }
  } catch { /* non-blocking */ }
  emit({
    protocol: "OTel", eventType: "SpanStart", runId: params.runId, agentId: params.agentId,
    payload: { traceId: params.traceId, spanId, parentSpanId: params.parentSpanId, operationName: params.operationName, startTimeMs, attributes: params.attributes ?? {} },
    timestamp: startTimeMs,
  });
  return { spanId, startTimeMs };
}

async function endSpan(params: {
  runId: string; traceId: string; agentId: string; spanId: string; startTimeMs: number;
  status: "ok" | "error"; attributes?: Record<string, unknown>; logs?: unknown[];
}) {
  const endTimeMs = Date.now();
  const durationMs = endTimeMs - params.startTimeMs;
  try {
    const db = await getDb();
    if (db) {
      await db.update(otelSpans).set({ endTimeMs, durationMs, status: params.status, attributes: params.attributes, logs: params.logs ?? [] }).where(eq(otelSpans.spanId, params.spanId));
    }
  } catch { /* non-blocking */ }
  emit({
    protocol: "OTel", eventType: "SpanEnd", runId: params.runId, agentId: params.agentId,
    payload: { traceId: params.traceId, spanId: params.spanId, endTimeMs, durationMs, status: params.status, attributes: params.attributes ?? {}, logs: params.logs ?? [] },
    timestamp: endTimeMs,
  });
}

function otelLog(runId: string, agentId: string, traceId: string, spanId: string, level: string, message: string, attributes?: Record<string, unknown>) {
  emit({
    protocol: "OTel", eventType: "Log", runId, agentId,
    payload: { traceId, spanId, level, message, attributes: attributes ?? {} },
    timestamp: Date.now(),
  });
}

// ── A2UI Helpers ──────────────────────────────────────────────────────────────

function a2uiCreateSurface(runId: string, surfaceId: string, agentId: string) {
  emit({ protocol: "A2UI", eventType: "createSurface", runId, agentId, payload: { version: "v0.9", createSurface: { surfaceId, catalogId: "https://agent-protocol-demo/a2ui/catalogs/agent-observability/v1" } }, timestamp: Date.now() });
}

function a2uiUpdateComponents(runId: string, surfaceId: string, agentId: string, components: unknown[]) {
  emit({ protocol: "A2UI", eventType: "updateComponents", runId, agentId, payload: { version: "v0.9", updateComponents: { surfaceId, components } }, timestamp: Date.now() });
}

function a2uiUpdateDataModel(runId: string, surfaceId: string, agentId: string, path: string, value: unknown) {
  emit({ protocol: "A2UI", eventType: "updateDataModel", runId, agentId, payload: { version: "v0.9", updateDataModel: { surfaceId, path, value } }, timestamp: Date.now() });
}

function a2uiDeleteSurface(runId: string, surfaceId: string, agentId: string) {
  emit({ protocol: "A2UI", eventType: "deleteSurface", runId, agentId, payload: { version: "v0.9", deleteSurface: { surfaceId } }, timestamp: Date.now() });
}

// ── A2A Helpers ───────────────────────────────────────────────────────────────

async function createA2ATask(runId: string, agentId: AgentId, a2aPayload: Record<string, unknown>) {
  const taskId = `task-${nanoid(8)}`;
  const db = await getDb();
  if (db) { await db.insert(agentTasks).values({ id: taskId, runId, agentId, status: "submitted", a2aPayload }); }
  emit({ protocol: "A2A", eventType: "TaskCreated", runId, taskId, agentId, payload: { taskId, agentId, status: "submitted", a2aPayload, agentCard: AGENT_CARDS[agentId] }, timestamp: Date.now() });
  return taskId;
}

async function updateA2ATaskStatus(runId: string, taskId: string, agentId: AgentId, status: TaskStatus, currentStep?: string, extra?: Record<string, unknown>) {
  const db = await getDb();
  if (db) {
    const updates: Record<string, unknown> = { status };
    if (currentStep) updates.currentStep = currentStep;
    if (status === "completed" || status === "failed" || status === "cancelled") updates.completedAt = new Date();
    if (extra?.latencyMs) updates.latencyMs = extra.latencyMs;
    if (extra?.tokenCount) updates.tokenCount = extra.tokenCount;
    if (extra?.artifact) updates.artifact = extra.artifact;
    await db.update(agentTasks).set(updates).where(eq(agentTasks.id, taskId));
  }
  emit({ protocol: "A2A", eventType: "TaskStatusUpdate", runId, taskId, agentId, payload: { taskId, agentId, status, currentStep, ...extra }, timestamp: Date.now() });
}

function emitBranchDecision(runId: string, agentId: AgentId, branch: BranchPath, reasoning: string, confidence: number) {
  emit({
    protocol: "A2A", eventType: "BranchDecision", runId, agentId,
    payload: { branch, reasoning, confidence, decidedAt: Date.now(), agentCard: AGENT_CARDS[agentId] },
    timestamp: Date.now(),
  });
}

function emitWorkflowMutation(runId: string, agentId: AgentId, graph: WorkflowGraph, reason: string) {
  emit({
    protocol: "A2A", eventType: "WorkflowMutation", runId, agentId,
    payload: { graph, reason, mutatedAt: Date.now() },
    timestamp: Date.now(),
  });
}

// ── Branch Classification ─────────────────────────────────────────────────────

function classifyGoal(goal: string): { branch: BranchPath; confidence: number; reasoning: string } {
  const g = goal.toLowerCase();

  if (g.includes("approve") || g.includes("sign off") || g.includes("review and confirm") || g.includes("authorization")) {
    return { branch: "needs_approval", confidence: 0.91, reasoning: "Goal requires human sign-off before output is delivered" };
  }
  if (g.includes("risk") || g.includes("compliance") || g.includes("legal") || g.includes("policy") || g.includes("regulation")) {
    return { branch: "risky_output", confidence: 0.87, reasoning: "Goal touches regulated or sensitive domains — Compliance Agent required" };
  }
  if (g.includes("verify") || g.includes("fact-check") || g.includes("accuracy") || g.includes("validate") || g.includes("confirm")) {
    return { branch: "low_confidence", reasoning: "Goal requires high factual accuracy — Verifier Agent will check confidence", confidence: 0.78 };
  }
  if (g.split(" ").length < 8 && !g.includes("report") && !g.includes("analysis") && !g.includes("write") && !g.includes("research")) {
    return { branch: "simple_answer", confidence: 0.95, reasoning: "Goal is a concise factual question — Planner can answer directly" };
  }
  return { branch: "needs_research", confidence: 0.88, reasoning: "Goal requires deep research and structured writing — standard pipeline" };
}

// ── Workflow Graph Builder ────────────────────────────────────────────────────

function buildWorkflowGraph(branch: BranchPath): WorkflowGraph {
  const base: WorkflowGraph = { nodes: [], edges: [], activePath: branch };

  const planner: WorkflowNode = { id: "planner-agent", label: "Planner", status: "pending" };
  const research: WorkflowNode = { id: "research-agent", label: "Research", status: "pending" };
  const writer: WorkflowNode = { id: "writer-agent", label: "Writer", status: "pending" };
  const verifier: WorkflowNode = { id: "verifier-agent", label: "Verifier", status: "pending" };
  const compliance: WorkflowNode = { id: "compliance-agent", label: "Compliance", status: "pending" };
  const humanGate: WorkflowNode = { id: "human-gate", label: "Human Gate", status: "pending" };

  switch (branch) {
    case "simple_answer":
      base.nodes = [planner];
      base.edges = [];
      break;
    case "needs_research":
      base.nodes = [planner, research, writer];
      base.edges = [
        { from: "planner-agent", to: "research-agent", label: "delegate" },
        { from: "research-agent", to: "writer-agent", label: "context" },
      ];
      break;
    case "low_confidence":
      base.nodes = [planner, research, verifier, writer];
      base.edges = [
        { from: "planner-agent", to: "research-agent", label: "delegate" },
        { from: "research-agent", to: "verifier-agent", label: "verify" },
        { from: "verifier-agent", to: "research-agent", label: "loop-back", conditional: true },
        { from: "verifier-agent", to: "writer-agent", label: "pass", conditional: true },
      ];
      break;
    case "needs_approval":
      base.nodes = [planner, research, humanGate, writer];
      base.edges = [
        { from: "planner-agent", to: "research-agent", label: "delegate" },
        { from: "research-agent", to: "human-gate", label: "await approval" },
        { from: "human-gate", to: "writer-agent", label: "approved", conditional: true },
      ];
      break;
    case "risky_output":
      base.nodes = [planner, research, writer, compliance];
      base.edges = [
        { from: "planner-agent", to: "research-agent", label: "delegate" },
        { from: "research-agent", to: "writer-agent", label: "context" },
        { from: "writer-agent", to: "compliance-agent", label: "scan" },
        { from: "compliance-agent", to: "writer-agent", label: "retry", conditional: true },
      ];
      break;
  }

  return base;
}

// ── Agent Simulations ─────────────────────────────────────────────────────────

async function runPlannerMCPTools(runId: string, traceId: string, parentSpanId: string, goal: string) {
  // Simulate MCP-style tool calls before branching
  const toolSpan = await startSpan({ runId, traceId, agentId: "planner-agent", operationName: "planner.mcp_tools", parentSpanId });
  otelLog(runId, "planner-agent", traceId, toolSpan.spanId, "info", "Invoking MCP tools for goal classification");

  const toolCallId1 = nanoid();
  emit({ protocol: "AG-UI", eventType: "ToolCallStart", runId, agentId: "planner-agent", payload: { toolCallId: toolCallId1, toolCallName: "mcp::vector_search", parentMessageId: null }, timestamp: Date.now() });
  await sleep(350);
  emit({ protocol: "AG-UI", eventType: "ToolCallArgs", runId, agentId: "planner-agent", payload: { toolCallId: toolCallId1, delta: JSON.stringify({ query: goal, topK: 5 }) }, timestamp: Date.now() });
  await sleep(300);
  emit({ protocol: "AG-UI", eventType: "ToolCallEnd", runId, agentId: "planner-agent", payload: { toolCallId: toolCallId1, result: { hits: 3, confidence: 0.74 } }, timestamp: Date.now() });
  otelLog(runId, "planner-agent", traceId, toolSpan.spanId, "info", "mcp::vector_search returned 3 hits (confidence 0.74)");

  await sleep(200);
  if (isCancelled(runId)) { await endSpan({ runId, traceId, agentId: "planner-agent", spanId: toolSpan.spanId, startTimeMs: toolSpan.startTimeMs, status: "ok" }); return; }

  const toolCallId2 = nanoid();
  emit({ protocol: "AG-UI", eventType: "ToolCallStart", runId, agentId: "planner-agent", payload: { toolCallId: toolCallId2, toolCallName: "mcp::web_search", parentMessageId: null }, timestamp: Date.now() });
  await sleep(400);
  emit({ protocol: "AG-UI", eventType: "ToolCallArgs", runId, agentId: "planner-agent", payload: { toolCallId: toolCallId2, delta: JSON.stringify({ query: goal.slice(0, 60), maxResults: 3 }) }, timestamp: Date.now() });
  await sleep(350);
  emit({ protocol: "AG-UI", eventType: "ToolCallEnd", runId, agentId: "planner-agent", payload: { toolCallId: toolCallId2, result: { results: 3, freshness: "recent" } }, timestamp: Date.now() });
  otelLog(runId, "planner-agent", traceId, toolSpan.spanId, "info", "mcp::web_search returned 3 recent results");

  await endSpan({ runId, traceId, agentId: "planner-agent", spanId: toolSpan.spanId, startTimeMs: toolSpan.startTimeMs, status: "ok", attributes: { toolsInvoked: 2 } });
}

async function runPlannerAgent(runId: string, traceId: string, userGoal: string, graph: WorkflowGraph): Promise<{ taskId: string | null; branch: BranchPath }> {
  const agentId: AgentId = "planner-agent";
  const runSpan = await startSpan({ runId, traceId, agentId, operationName: "planner.run", attributes: { goal: userGoal } });
  const agRunId = `agui-run-${nanoid(6)}`;

  emit({ protocol: "AG-UI", eventType: "RunStarted", runId, agentId, payload: { threadId: runId, runId: agRunId, agentId }, timestamp: Date.now() });

  const taskId = await createA2ATask(runId, agentId, { messageId: nanoid(), role: "user", parts: [{ type: "text", text: userGoal }], contextId: runId });
  await sleep(300);
  if (isCancelled(runId)) { await updateA2ATaskStatus(runId, taskId, agentId, "cancelled"); return { taskId: null, branch: "needs_research" }; }

  await updateA2ATaskStatus(runId, taskId, agentId, "working", "Classifying goal and invoking MCP tools");
  emit({ protocol: "AG-UI", eventType: "StepStarted", runId, agentId, payload: { stepName: "classify-goal", taskId }, timestamp: Date.now() });

  // A2UI: Planner surface
  const surfaceId = `surface-planner-${runId}`;
  a2uiCreateSurface(runId, surfaceId, agentId);
  a2uiUpdateComponents(runId, surfaceId, agentId, [
    { id: "header", type: "Text", props: { text: "Planner — Dynamic Goal Classification", variant: "heading" } },
    { id: "status-badge", type: "Badge", props: { text: "Classifying", color: "violet" } },
    { id: "mcp-tools", type: "Text", props: { text: "Invoking MCP tools…", variant: "body" } },
  ]);

  // MCP tool calls
  await runPlannerMCPTools(runId, traceId, runSpan.spanId, userGoal);
  if (isCancelled(runId)) { await updateA2ATaskStatus(runId, taskId, agentId, "cancelled"); return { taskId: null, branch: "needs_research" }; }

  await sleep(200);

  // Branch decision
  const { branch, confidence, reasoning } = classifyGoal(userGoal);
  emitBranchDecision(runId, agentId, branch, reasoning, confidence);
  otelLog(runId, agentId, traceId, runSpan.spanId, "info", `Branch decision: ${branch}`, { branch, confidence, reasoning });

  // Update graph with decision
  const updatedGraph = { ...graph, activePath: branch };
  emitWorkflowMutation(runId, agentId, updatedGraph, `Planner selected branch: ${branch}`);

  a2uiUpdateComponents(runId, surfaceId, agentId, [
    { id: "status-badge", type: "Badge", props: { text: "Branch Selected", color: "violet" } },
    { id: "branch-info", type: "Text", props: { text: `Branch: ${branch} (confidence ${(confidence * 100).toFixed(0)}%)`, variant: "body" } },
    { id: "reasoning", type: "Text", props: { text: reasoning, variant: "caption" } },
    { id: "mcp-tools", type: "Text", props: { text: "MCP tools: vector_search ✓  web_search ✓", variant: "caption" } },
  ]);

  // Stream branch reasoning via AG-UI text
  const msgId = nanoid();
  emit({ protocol: "AG-UI", eventType: "TextMessageStart", runId, agentId, payload: { messageId: msgId, role: "assistant" }, timestamp: Date.now() });
  const chunks = [`Branch selected: **${branch}**\n`, `Confidence: ${(confidence * 100).toFixed(0)}%\n`, `Reasoning: ${reasoning}\n`, `Pipeline: ${graph.nodes.map(n => n.label).join(" → ")}`];
  for (const c of chunks) {
    await sleep(120);
    emit({ protocol: "AG-UI", eventType: "TextMessageContent", runId, agentId, payload: { messageId: msgId, delta: c }, timestamp: Date.now() });
  }
  emit({ protocol: "AG-UI", eventType: "TextMessageEnd", runId, agentId, payload: { messageId: msgId }, timestamp: Date.now() });

  emit({ protocol: "AG-UI", eventType: "StepFinished", runId, agentId, payload: { stepName: "classify-goal", taskId }, timestamp: Date.now() });

  const tokenCount = 120 + Math.floor(Math.random() * 40);
  await updateA2ATaskStatus(runId, taskId, agentId, "completed", `Branch selected: ${branch}`, { latencyMs: Date.now() - runSpan.startTimeMs, tokenCount, artifact: { type: "branch-decision", branch, confidence, reasoning } });

  a2uiUpdateDataModel(runId, surfaceId, agentId, "/status", "completed");
  a2uiUpdateComponents(runId, surfaceId, agentId, [{ id: "status-badge", type: "Badge", props: { text: "Completed", color: "green" } }]);

  await endSpan({ runId, traceId, agentId, spanId: runSpan.spanId, startTimeMs: runSpan.startTimeMs, status: "ok", attributes: { branch, confidence, tokenCount, taskId } });
  emit({ protocol: "AG-UI", eventType: "RunFinished", runId, agentId, payload: { threadId: runId, runId: agRunId, result: { branch, confidence } }, timestamp: Date.now() });

  return { taskId, branch };
}

async function runResearchAgent(runId: string, traceId: string, plannerTaskId: string): Promise<{ taskId: string | null; confidence: number }> {
  const agentId: AgentId = "research-agent";
  const runSpan = await startSpan({ runId, traceId, agentId, operationName: "research.run", attributes: { plannerTaskId } });
  const agRunId = `agui-run-${nanoid(6)}`;

  emit({ protocol: "AG-UI", eventType: "RunStarted", runId, agentId, payload: { threadId: runId, runId: agRunId, agentId }, timestamp: Date.now() });

  const taskId = await createA2ATask(runId, agentId, { messageId: nanoid(), role: "user", parts: [{ type: "text", text: "Retrieve context for writing brief" }], contextId: runId, metadata: { delegatedBy: "planner-agent", plannerTaskId } });
  await sleep(300);
  if (isCancelled(runId)) { await updateA2ATaskStatus(runId, taskId, agentId, "cancelled"); return { taskId: null, confidence: 0 }; }

  await updateA2ATaskStatus(runId, taskId, agentId, "working", "Searching vector database");
  emit({ protocol: "AG-UI", eventType: "StepStarted", runId, agentId, payload: { stepName: "search-kb", taskId }, timestamp: Date.now() });

  const surfaceId = `surface-research-${runId}`;
  a2uiCreateSurface(runId, surfaceId, agentId);
  a2uiUpdateComponents(runId, surfaceId, agentId, [
    { id: "header", type: "Text", props: { text: "Research — Knowledge Retrieval", variant: "heading" } },
    { id: "status-badge", type: "Badge", props: { text: "Searching", color: "cyan" } },
    { id: "progress", type: "ProgressBar", props: { value: 0, max: 100 } },
    { id: "confidence-score", type: "Text", props: { text: "Confidence: computing…", variant: "caption" } },
  ]);

  const searchSpan = await startSpan({ runId, traceId, agentId, operationName: "research.search_kb", parentSpanId: runSpan.spanId });
  otelLog(runId, agentId, traceId, searchSpan.spanId, "info", "Initiating vector database search", { index: "main-kb" });

  const steps = [
    { step: "Querying vector index", progress: 20, docs: 0 },
    { step: "Retrieving top-k documents", progress: 45, docs: 12 },
    { step: "Re-ranking by relevance", progress: 70, docs: 8 },
    { step: "Synthesizing findings", progress: 90, docs: 5 },
  ];

  for (const s of steps) {
    await sleep(380);
    if (isCancelled(runId)) { await updateA2ATaskStatus(runId, taskId, agentId, "cancelled"); return { taskId: null, confidence: 0 }; }
    await updateA2ATaskStatus(runId, taskId, agentId, "working", s.step);
    a2uiUpdateDataModel(runId, surfaceId, agentId, "/", { progress: s.progress, docs: s.docs, step: s.step });
    a2uiUpdateComponents(runId, surfaceId, agentId, [
      { id: "progress", type: "ProgressBar", props: { value: s.progress, max: 100 } },
    ]);
  }

  // Confidence score — slightly randomised
  const confidence = 0.68 + Math.random() * 0.25;
  otelLog(runId, agentId, traceId, searchSpan.spanId, "info", `Search complete: 5 documents retrieved (confidence ${confidence.toFixed(2)})`, { docsRetrieved: 5, confidence });
  await endSpan({ runId, traceId, agentId, spanId: searchSpan.spanId, startTimeMs: searchSpan.startTimeMs, status: "ok", attributes: { docsRetrieved: 5, confidence } });
  emit({ protocol: "AG-UI", eventType: "StepFinished", runId, agentId, payload: { stepName: "search-kb", taskId }, timestamp: Date.now() });

  a2uiUpdateComponents(runId, surfaceId, agentId, [
    { id: "confidence-score", type: "Text", props: { text: `Confidence: ${(confidence * 100).toFixed(0)}%`, variant: "caption" } },
  ]);

  const tokenCount = 320 + Math.floor(Math.random() * 80);
  await updateA2ATaskStatus(runId, taskId, agentId, "completed", "Research complete", { latencyMs: Date.now() - runSpan.startTimeMs, tokenCount, artifact: { type: "research-context", confidence, docsUsed: 5 } });
  a2uiUpdateComponents(runId, surfaceId, agentId, [{ id: "status-badge", type: "Badge", props: { text: "Completed", color: "green" } }]);

  await endSpan({ runId, traceId, agentId, spanId: runSpan.spanId, startTimeMs: runSpan.startTimeMs, status: "ok", attributes: { tokenCount, confidence, taskId } });
  emit({ protocol: "AG-UI", eventType: "RunFinished", runId, agentId, payload: { threadId: runId, runId: agRunId, result: { confidence, docsUsed: 5 } }, timestamp: Date.now() });

  return { taskId, confidence };
}

async function runVerifierAgent(runId: string, traceId: string, researchTaskId: string, iteration: number): Promise<{ taskId: string | null; pass: boolean }> {
  const agentId: AgentId = "verifier-agent";
  const runSpan = await startSpan({ runId, traceId, agentId, operationName: "verifier.run", attributes: { researchTaskId, loop_iteration: iteration } });
  const agRunId = `agui-run-${nanoid(6)}`;

  emit({ protocol: "AG-UI", eventType: "RunStarted", runId, agentId, payload: { threadId: runId, runId: agRunId, agentId }, timestamp: Date.now() });

  const taskId = await createA2ATask(runId, agentId, { messageId: nanoid(), role: "user", parts: [{ type: "text", text: "Verify research confidence and factual consistency" }], contextId: runId, metadata: { delegatedBy: "planner-agent", researchTaskId, iteration } });
  await sleep(250);
  if (isCancelled(runId)) { await updateA2ATaskStatus(runId, taskId, agentId, "cancelled"); return { taskId: null, pass: false }; }

  await updateA2ATaskStatus(runId, taskId, agentId, "working", `Verifying confidence (iteration ${iteration})`);
  emit({ protocol: "AG-UI", eventType: "StepStarted", runId, agentId, payload: { stepName: "verify-confidence", taskId }, timestamp: Date.now() });

  const surfaceId = `surface-verifier-${runId}`;
  if (iteration === 1) {
    a2uiCreateSurface(runId, surfaceId, agentId);
    a2uiUpdateComponents(runId, surfaceId, agentId, [
      { id: "header", type: "Text", props: { text: "Verifier — Confidence Check", variant: "heading" } },
      { id: "status-badge", type: "Badge", props: { text: "Verifying", color: "amber" } },
      { id: "iteration", type: "Text", props: { text: `Iteration: ${iteration}`, variant: "caption" } },
    ]);
  } else {
    a2uiUpdateDataModel(runId, surfaceId, agentId, "/iteration", iteration);
    a2uiUpdateComponents(runId, surfaceId, agentId, [
      { id: "status-badge", type: "Badge", props: { text: `Re-verifying (×${iteration})`, color: "amber" } },
      { id: "iteration", type: "Text", props: { text: `Iteration: ${iteration}`, variant: "caption" } },
    ]);
  }

  const verifySpan = await startSpan({ runId, traceId, agentId, operationName: "verifier.check", parentSpanId: runSpan.spanId, attributes: { iteration } });
  otelLog(runId, agentId, traceId, verifySpan.spanId, "info", `Running confidence check (iteration ${iteration})`);

  await sleep(600);
  if (isCancelled(runId)) { await updateA2ATaskStatus(runId, taskId, agentId, "cancelled"); return { taskId: null, pass: false }; }

  // Pass on second iteration or randomly on first
  const pass = iteration >= 2 || Math.random() > 0.45;
  const score = pass ? 0.82 + Math.random() * 0.12 : 0.55 + Math.random() * 0.12;

  otelLog(runId, agentId, traceId, verifySpan.spanId, pass ? "info" : "warn", `Verification ${pass ? "passed" : "failed"} (score ${score.toFixed(2)})`, { pass, score, iteration });
  await endSpan({ runId, traceId, agentId, spanId: verifySpan.spanId, startTimeMs: verifySpan.startTimeMs, status: "ok", attributes: { pass, score, iteration } });

  const msgId = nanoid();
  emit({ protocol: "AG-UI", eventType: "TextMessageStart", runId, agentId, payload: { messageId: msgId, role: "assistant" }, timestamp: Date.now() });
  const verdict = pass
    ? `✓ Confidence check passed (score ${(score * 100).toFixed(0)}%) — proceeding to Writer`
    : `✗ Confidence below threshold (score ${(score * 100).toFixed(0)}%) — looping back to Research`;
  emit({ protocol: "AG-UI", eventType: "TextMessageContent", runId, agentId, payload: { messageId: msgId, delta: verdict }, timestamp: Date.now() });
  emit({ protocol: "AG-UI", eventType: "TextMessageEnd", runId, agentId, payload: { messageId: msgId }, timestamp: Date.now() });

  emit({ protocol: "AG-UI", eventType: "StepFinished", runId, agentId, payload: { stepName: "verify-confidence", taskId }, timestamp: Date.now() });

  const tokenCount = 80 + Math.floor(Math.random() * 40);
  await updateA2ATaskStatus(runId, taskId, agentId, "completed", pass ? "Passed" : "Loop-back triggered", { latencyMs: Date.now() - runSpan.startTimeMs, tokenCount, artifact: { type: "verification-result", pass, score, iteration } });
  a2uiUpdateComponents(runId, surfaceId, agentId, [{ id: "status-badge", type: "Badge", props: { text: pass ? "Passed" : "Loop-back", color: pass ? "green" : "amber" } }]);

  await endSpan({ runId, traceId, agentId, spanId: runSpan.spanId, startTimeMs: runSpan.startTimeMs, status: "ok", attributes: { pass, score, iteration, tokenCount, taskId } });
  emit({ protocol: "AG-UI", eventType: "RunFinished", runId, agentId, payload: { threadId: runId, runId: agRunId, result: { pass, score } }, timestamp: Date.now() });

  return { taskId, pass };
}

async function runHumanGate(runId: string, traceId: string): Promise<{ approved: boolean; note?: string }> {
  // Emit HumanInputRequired — pauses the workflow
  emit({
    protocol: "A2A", eventType: "HumanInputRequired", runId,
    payload: { question: "The Research Agent has completed its findings. Please review and approve before the Writer Agent proceeds.", options: ["approve", "reject"], runId },
    timestamp: Date.now(),
  });
  emit({ protocol: "AG-UI", eventType: "StepStarted", runId, agentId: "planner-agent", payload: { stepName: "human-approval-gate", taskId: null }, timestamp: Date.now() });

  // A2UI: Render approval form surface
  const surfaceId = `surface-approval-${runId}`;
  a2uiCreateSurface(runId, surfaceId, "planner-agent");
  a2uiUpdateComponents(runId, surfaceId, "planner-agent", [
    { id: "header", type: "Text", props: { text: "Human Approval Required", variant: "heading" } },
    { id: "description", type: "Text", props: { text: "Research Agent has completed its findings. Please review and approve before the Writer Agent proceeds.", variant: "body" } },
    { id: "approve-btn", type: "Button", props: { label: "Approve", action: "human_input:approve", color: "green" } },
    { id: "reject-btn", type: "Button", props: { label: "Reject", action: "human_input:reject", color: "red" } },
  ]);

  const gateSpan = await startSpan({ runId, traceId, agentId: "planner-agent", operationName: "workflow.human_gate", attributes: { waitingForApproval: true } });
  otelLog(runId, "planner-agent", traceId, gateSpan.spanId, "info", "Workflow paused — awaiting human approval");

  const { approved, note } = await waitForHumanInput(runId);

  otelLog(runId, "planner-agent", traceId, gateSpan.spanId, "info", `Human gate resolved: ${approved ? "approved" : "rejected"}`, { approved, note });
  await endSpan({ runId, traceId, agentId: "planner-agent", spanId: gateSpan.spanId, startTimeMs: gateSpan.startTimeMs, status: "ok", attributes: { approved, note } });

  emit({
    protocol: "A2A", eventType: "HumanInputReceived", runId,
    payload: { approved, note, resolvedAt: Date.now() },
    timestamp: Date.now(),
  });
  emit({ protocol: "AG-UI", eventType: "StepFinished", runId, agentId: "planner-agent", payload: { stepName: "human-approval-gate", taskId: null }, timestamp: Date.now() });

  a2uiUpdateComponents(runId, surfaceId, "planner-agent", [
    { id: "header", type: "Text", props: { text: approved ? "Approved ✓" : "Rejected ✗", variant: "heading" } },
    { id: "description", type: "Text", props: { text: note ?? (approved ? "Workflow continues to Writer Agent." : "Workflow stopped."), variant: "body" } },
  ]);

  return { approved, note };
}

async function runComplianceAgent(runId: string, traceId: string, writerTaskId: string, iteration: number): Promise<{ taskId: string | null; pass: boolean; guidance?: string }> {
  const agentId: AgentId = "compliance-agent";
  const runSpan = await startSpan({ runId, traceId, agentId, operationName: "compliance.run", attributes: { writerTaskId, loop_iteration: iteration } });
  const agRunId = `agui-run-${nanoid(6)}`;

  emit({ protocol: "AG-UI", eventType: "RunStarted", runId, agentId, payload: { threadId: runId, runId: agRunId, agentId }, timestamp: Date.now() });

  const taskId = await createA2ATask(runId, agentId, { messageId: nanoid(), role: "user", parts: [{ type: "text", text: "Scan Writer output for risk and policy compliance" }], contextId: runId, metadata: { delegatedBy: "writer-agent", writerTaskId, iteration } });
  await sleep(250);
  if (isCancelled(runId)) { await updateA2ATaskStatus(runId, taskId, agentId, "cancelled"); return { taskId: null, pass: false }; }

  await updateA2ATaskStatus(runId, taskId, agentId, "working", `Scanning for risk (iteration ${iteration})`);
  emit({ protocol: "AG-UI", eventType: "StepStarted", runId, agentId, payload: { stepName: "scan-risk", taskId }, timestamp: Date.now() });

  const surfaceId = `surface-compliance-${runId}`;
  if (iteration === 1) {
    a2uiCreateSurface(runId, surfaceId, agentId);
    a2uiUpdateComponents(runId, surfaceId, agentId, [
      { id: "header", type: "Text", props: { text: "Compliance — Risk Scan", variant: "heading" } },
      { id: "status-badge", type: "Badge", props: { text: "Scanning", color: "red" } },
    ]);
  }

  const scanSpan = await startSpan({ runId, traceId, agentId, operationName: "compliance.scan", parentSpanId: runSpan.spanId, attributes: { iteration } });
  otelLog(runId, agentId, traceId, scanSpan.spanId, "info", `Running risk scan (iteration ${iteration})`);

  await sleep(700);
  if (isCancelled(runId)) { await updateA2ATaskStatus(runId, taskId, agentId, "cancelled"); return { taskId: null, pass: false }; }

  // Pass on second iteration
  const pass = iteration >= 2 || Math.random() > 0.4;
  const guidance = pass ? undefined : "Output contains potentially sensitive claims — please add appropriate caveats and citations.";

  otelLog(runId, agentId, traceId, scanSpan.spanId, pass ? "info" : "warn", `Compliance scan ${pass ? "passed" : "flagged"}`, { pass, guidance });
  await endSpan({ runId, traceId, agentId, spanId: scanSpan.spanId, startTimeMs: scanSpan.startTimeMs, status: "ok", attributes: { pass, guidance, iteration } });

  const msgId = nanoid();
  emit({ protocol: "AG-UI", eventType: "TextMessageStart", runId, agentId, payload: { messageId: msgId, role: "assistant" }, timestamp: Date.now() });
  emit({ protocol: "AG-UI", eventType: "TextMessageContent", runId, agentId, payload: { messageId: msgId, delta: pass ? "✓ Compliance scan passed — output cleared for delivery." : `✗ Risk flagged — ${guidance}` }, timestamp: Date.now() });
  emit({ protocol: "AG-UI", eventType: "TextMessageEnd", runId, agentId, payload: { messageId: msgId }, timestamp: Date.now() });

  emit({ protocol: "AG-UI", eventType: "StepFinished", runId, agentId, payload: { stepName: "scan-risk", taskId }, timestamp: Date.now() });

  const tokenCount = 60 + Math.floor(Math.random() * 30);
  await updateA2ATaskStatus(runId, taskId, agentId, "completed", pass ? "Passed" : "Retry triggered", { latencyMs: Date.now() - runSpan.startTimeMs, tokenCount, artifact: { type: "compliance-result", pass, guidance, iteration } });
  a2uiUpdateComponents(runId, surfaceId, agentId, [{ id: "status-badge", type: "Badge", props: { text: pass ? "Cleared" : "Flagged", color: pass ? "green" : "red" } }]);

  await endSpan({ runId, traceId, agentId, spanId: runSpan.spanId, startTimeMs: runSpan.startTimeMs, status: "ok", attributes: { pass, guidance, iteration, tokenCount, taskId } });
  emit({ protocol: "AG-UI", eventType: "RunFinished", runId, agentId, payload: { threadId: runId, runId: agRunId, result: { pass, guidance } }, timestamp: Date.now() });

  return { taskId, pass, guidance };
}

async function runWriterAgent(runId: string, traceId: string, researchTaskId: string, iteration = 1, complianceGuidance?: string): Promise<string | null> {
  const agentId: AgentId = "writer-agent";
  const runSpan = await startSpan({ runId, traceId, agentId, operationName: "writer.run", attributes: { researchTaskId, loop_iteration: iteration, retry_reason: complianceGuidance ?? null } });
  const agRunId = `agui-run-${nanoid(6)}`;

  emit({ protocol: "AG-UI", eventType: "RunStarted", runId, agentId, payload: { threadId: runId, runId: agRunId, agentId }, timestamp: Date.now() });

  const taskId = await createA2ATask(runId, agentId, { messageId: nanoid(), role: "user", parts: [{ type: "text", text: complianceGuidance ? `Revise output: ${complianceGuidance}` : "Generate polished written output from research context" }], contextId: runId, metadata: { delegatedBy: "research-agent", researchTaskId, iteration } });
  await sleep(300);
  if (isCancelled(runId)) { await updateA2ATaskStatus(runId, taskId, agentId, "cancelled"); return null; }

  await updateA2ATaskStatus(runId, taskId, agentId, "working", iteration > 1 ? `Revising output (iteration ${iteration})` : "Drafting content from research context");
  emit({ protocol: "AG-UI", eventType: "StepStarted", runId, agentId, payload: { stepName: "draft-content", taskId }, timestamp: Date.now() });

  const surfaceId = `surface-writer-${runId}`;
  if (iteration === 1) {
    a2uiCreateSurface(runId, surfaceId, agentId);
    a2uiUpdateComponents(runId, surfaceId, agentId, [
      { id: "header", type: "Text", props: { text: "Writer — Content Generation", variant: "heading" } },
      { id: "status-badge", type: "Badge", props: { text: "Drafting", color: "amber" } },
      { id: "word-count", type: "Text", props: { text: "0 words", variant: "caption" } },
    ]);
  } else {
    a2uiUpdateComponents(runId, surfaceId, agentId, [
      { id: "status-badge", type: "Badge", props: { text: `Revising (×${iteration})`, color: "amber" } },
    ]);
  }

  const draftSpan = await startSpan({ runId, traceId, agentId, operationName: "writer.draft", parentSpanId: runSpan.spanId, attributes: { iteration } });
  otelLog(runId, agentId, traceId, draftSpan.spanId, "info", iteration > 1 ? `Revising content per compliance guidance (iteration ${iteration})` : "Starting content generation from research context", { iteration });

  const articleChunks = iteration === 1 ? [
    "# Multi-Agent Protocol Architecture\n\n",
    "Modern agentic systems require robust communication protocols to coordinate effectively. ",
    "The A2A protocol provides a standardised task lifecycle — **submitted → working → completed** — enabling agents to delegate work reliably.\n\n",
    "## Dynamic Workflow Orchestration\n\n",
    "Unlike static pipelines, dynamic workflows select their path at runtime. ",
    "The Planner evaluates the user goal, invokes MCP tools, and routes to the optimal branch.\n\n",
    "## AG-UI Event Streaming\n\n",
    "AG-UI bridges agent backends and user interfaces through a rich event model, giving frontends real-time visibility into agent execution.\n\n",
    "## A2UI Declarative Surfaces\n\n",
    "A2UI enables agents to describe UI components declaratively — approval forms, progress bars, and status cards — rendered natively by the client.",
  ] : [
    "# Multi-Agent Protocol Architecture (Revised)\n\n",
    "**Note:** This revision incorporates compliance guidance to ensure appropriate caveats and citations.\n\n",
    "Modern agentic systems require robust communication protocols. ",
    "All claims in this document are based on publicly available protocol specifications and should be independently verified.\n\n",
    "The A2A protocol provides a standardised task lifecycle, AG-UI handles streaming events, and A2UI manages declarative surfaces.",
  ];

  const msgId = nanoid();
  emit({ protocol: "AG-UI", eventType: "TextMessageStart", runId, agentId, payload: { messageId: msgId, role: "assistant" }, timestamp: Date.now() });

  let wordCount = 0;
  let fullText = "";
  for (const chunk of articleChunks) {
    await sleep(160);
    if (isCancelled(runId)) {
      emit({ protocol: "AG-UI", eventType: "TextMessageEnd", runId, agentId, payload: { messageId: msgId }, timestamp: Date.now() });
      await updateA2ATaskStatus(runId, taskId, agentId, "cancelled");
      return null;
    }
    emit({ protocol: "AG-UI", eventType: "TextMessageContent", runId, agentId, payload: { messageId: msgId, delta: chunk }, timestamp: Date.now() });
    fullText += chunk;
    wordCount += chunk.split(/\s+/).filter(Boolean).length;
    a2uiUpdateDataModel(runId, surfaceId, agentId, "/", { wordCount, preview: fullText.slice(0, 200) });
    a2uiUpdateComponents(runId, surfaceId, agentId, [{ id: "word-count", type: "Text", props: { text: `${wordCount} words`, variant: "caption" } }]);
  }
  emit({ protocol: "AG-UI", eventType: "TextMessageEnd", runId, agentId, payload: { messageId: msgId }, timestamp: Date.now() });

  await endSpan({ runId, traceId, agentId, spanId: draftSpan.spanId, startTimeMs: draftSpan.startTimeMs, status: "ok", attributes: { wordCount, iteration } });
  emit({ protocol: "AG-UI", eventType: "StepFinished", runId, agentId, payload: { stepName: "draft-content", taskId }, timestamp: Date.now() });

  const tokenCount = 480 + Math.floor(Math.random() * 120);
  await updateA2ATaskStatus(runId, taskId, agentId, "completed", `Content generated (iteration ${iteration})`, { latencyMs: Date.now() - runSpan.startTimeMs, tokenCount, artifact: { type: "article", wordCount, content: fullText, iteration } });
  a2uiUpdateComponents(runId, surfaceId, agentId, [{ id: "status-badge", type: "Badge", props: { text: "Completed", color: "green" } }]);

  await endSpan({ runId, traceId, agentId, spanId: runSpan.spanId, startTimeMs: runSpan.startTimeMs, status: "ok", attributes: { tokenCount, wordCount, iteration, taskId } });
  emit({ protocol: "AG-UI", eventType: "RunFinished", runId, agentId, payload: { threadId: runId, runId: agRunId, result: { wordCount, iteration } }, timestamp: Date.now() });

  return taskId;
}

// ── Main Pipeline Orchestrator ────────────────────────────────────────────────

export async function startAgentPipeline(userGoal: string, forceBranch?: BranchPath): Promise<string> {
  const runId = `run-${nanoid(8)}`;
  const traceId = hexId(32);

  const db = await getDb();
  if (db) {
    await db.insert(agentRuns).values({ id: runId, status: "submitted", traceId, metadata: { userGoal, forceBranch: forceBranch ?? null } });
  }

  emit({ protocol: "A2A", eventType: "RunCreated", runId, payload: { runId, traceId, userGoal, forceBranch: forceBranch ?? null }, timestamp: Date.now() });

  (async () => {
    try {
      if (db) await db.update(agentRuns).set({ status: "working" }).where(eq(agentRuns.id, runId));

      // ── Phase 1: Planner classifies goal and selects branch ──────────────────
      const { branch: classifiedBranch } = classifyGoal(userGoal);
      const branch: BranchPath = forceBranch ?? classifiedBranch;
      const graph = buildWorkflowGraph(branch);

      // Emit initial graph
      emitWorkflowMutation(runId, "planner-agent", graph, "Initial workflow graph constructed");

      const { taskId: plannerTaskId } = await runPlannerAgent(runId, traceId, userGoal, graph);
      if (!plannerTaskId || isCancelled(runId)) {
        if (db) await db.update(agentRuns).set({ status: "cancelled", completedAt: new Date() }).where(eq(agentRuns.id, runId));
        emit({ protocol: "A2A", eventType: "RunCancelled", runId, payload: { runId, cancelledAt: Date.now() }, timestamp: Date.now() });
        cancelledRuns.delete(runId);
        return;
      }

      // ── Phase 2: Branch execution ────────────────────────────────────────────

      if (branch === "simple_answer") {
        // Planner answers directly — no downstream agents
        if (db) await db.update(agentRuns).set({ status: "completed", completedAt: new Date() }).where(eq(agentRuns.id, runId));
        emit({ protocol: "A2A", eventType: "RunCompleted", runId, payload: { runId, traceId, branch, completedAt: Date.now() }, timestamp: Date.now() });
        return;
      }

      // All other branches need Research
      const { taskId: researchTaskId, confidence } = await runResearchAgent(runId, traceId, plannerTaskId);
      if (!researchTaskId || isCancelled(runId)) {
        if (db) await db.update(agentRuns).set({ status: "cancelled", completedAt: new Date() }).where(eq(agentRuns.id, runId));
        emit({ protocol: "A2A", eventType: "RunCancelled", runId, payload: { runId, cancelledAt: Date.now() }, timestamp: Date.now() });
        cancelledRuns.delete(runId);
        return;
      }

      let finalResearchTaskId = researchTaskId;

      if (branch === "low_confidence") {
        // Verifier loop — max 2 iterations
        let verifierPass = false;
        for (let i = 1; i <= 2 && !verifierPass; i++) {
          if (isCancelled(runId)) break;
          const { pass, taskId: vTaskId } = await runVerifierAgent(runId, traceId, finalResearchTaskId, i);
          verifierPass = pass;
          if (!pass && i < 2) {
            // Loop back to Research
            emit({ protocol: "A2A", eventType: "LoopIteration", runId, agentId: "verifier-agent", payload: { iteration: i, reason: "confidence_below_threshold", loopingTo: "research-agent" }, timestamp: Date.now() });
            const { taskId: reResearchId } = await runResearchAgent(runId, traceId, vTaskId ?? finalResearchTaskId);
            if (reResearchId) finalResearchTaskId = reResearchId;
          }
          if (!vTaskId || isCancelled(runId)) break;
        }
      }

      if (branch === "needs_approval") {
        // Human gate
        const { approved } = await runHumanGate(runId, traceId);
        if (!approved || isCancelled(runId)) {
          if (db) await db.update(agentRuns).set({ status: "cancelled", completedAt: new Date() }).where(eq(agentRuns.id, runId));
          emit({ protocol: "A2A", eventType: "RunCancelled", runId, payload: { runId, reason: "human_rejected", cancelledAt: Date.now() }, timestamp: Date.now() });
          return;
        }
      }

      // Writer (all branches except simple_answer)
      let writerTaskId = await runWriterAgent(runId, traceId, finalResearchTaskId, 1);
      if (!writerTaskId || isCancelled(runId)) {
        if (db) await db.update(agentRuns).set({ status: "cancelled", completedAt: new Date() }).where(eq(agentRuns.id, runId));
        emit({ protocol: "A2A", eventType: "RunCancelled", runId, payload: { runId, cancelledAt: Date.now() }, timestamp: Date.now() });
        cancelledRuns.delete(runId);
        return;
      }

      if (branch === "risky_output") {
        // Compliance loop — max 2 iterations
        let compliancePass = false;
        for (let i = 1; i <= 2 && !compliancePass; i++) {
          if (isCancelled(runId)) break;
          const { pass, guidance } = await runComplianceAgent(runId, traceId, writerTaskId!, i);
          compliancePass = pass;
          if (!pass && i < 2) {
            emit({ protocol: "A2A", eventType: "LoopIteration", runId, agentId: "compliance-agent", payload: { iteration: i, reason: "compliance_flagged", loopingTo: "writer-agent", guidance }, timestamp: Date.now() });
            const retryTaskId = await runWriterAgent(runId, traceId, finalResearchTaskId, i + 1, guidance);
            if (retryTaskId) writerTaskId = retryTaskId;
          }
        }
      }

      // ── Finalise ─────────────────────────────────────────────────────────────
      const tasks = db ? await db.select().from(agentTasks).where(eq(agentTasks.runId, runId)) : [];
      const totalTokens = tasks.reduce((s, t) => s + (t.tokenCount ?? 0), 0);
      if (db) await db.update(agentRuns).set({ status: "completed", completedAt: new Date(), totalTokens }).where(eq(agentRuns.id, runId));

      emit({ protocol: "A2A", eventType: "RunCompleted", runId, payload: { runId, traceId, branch, totalTokens, completedAt: Date.now() }, timestamp: Date.now() });

      // Clean up surfaces after delay
      setTimeout(() => {
        for (const s of ["planner", "research", "writer", "verifier", "compliance", "approval"]) {
          a2uiDeleteSurface(runId, `surface-${s}-${runId}`, "planner-agent");
        }
      }, 10000);

    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      if (db) await db.update(agentRuns).set({ status: "failed", completedAt: new Date(), errorMessage: msg }).where(eq(agentRuns.id, runId));
      emit({ protocol: "AG-UI", eventType: "RunError", runId, payload: { message: msg }, timestamp: Date.now() });
      emit({ protocol: "A2A", eventType: "RunFailed", runId, payload: { runId, error: msg }, timestamp: Date.now() });
    }
  })();

  return runId;
}
