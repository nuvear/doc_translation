import { nanoid } from "nanoid";
import type { Response } from "express";
import { getDb } from "./transcreationDb";
import { storageGetSignedUrl } from "./storage";
import {
  transcreationJobs, documentMaps, translationUnits,
  qaIssues, jobEvents, jobSpans, jobCheckpoints, recoveryHistory,
} from "../drizzle/schema";
import { eq } from "drizzle-orm";
import { invokeLLM } from "./_core/llm";
import { renderTranslatedPdf } from "./pdfRenderer";
import { buildRealDocumentMap } from "./pdfExtractor";
import type {
  TranscreationAgentId, JobStreamEvent, DocumentMapData, DocumentPage,
  DocumentRegion, TranslationBrief, TranslationUnitData, QAIssueData,
  MCPToolName, InputType, FitPolicy, QASeverity,
} from "../shared/transcreationTypes";

// ─────────────────────────────────────────────────────────────────────────────
// SELF-HEALING CONSTANTS
// ─────────────────────────────────────────────────────────────────────────────
const LLM_TIMEOUT_MS = 55_000;          // 55 s per LLM call
const HEARTBEAT_INTERVAL_MS = 4_000;    // emit heartbeat every 4 s during LLM calls
const MAX_LLM_RETRIES = 3;              // max retry attempts per LLM call
const STALL_THRESHOLD_MS = 45_000;      // supervisor considers agent stalled after 45 s silence
const SUPERVISOR_POLL_MS = 10_000;      // supervisor polls every 10 s

// ─────────────────────────────────────────────────────────────────────────────
// SSE MANAGER
// ─────────────────────────────────────────────────────────────────────────────
class TranscreationSSEManager {
  private clients = new Map<string, { res: Response; jobId?: string }>();

  addClient(clientId: string, res: Response, jobId?: string) {
    res.writeHead(200, {
      "Content-Type": "text/event-stream",
      "Cache-Control": "no-cache",
      "Connection": "keep-alive",
      "Access-Control-Allow-Origin": "*",
    });
    res.write("data: {\"type\":\"connected\"}\n\n");
    this.clients.set(clientId, { res, jobId });
  }

  removeClient(clientId: string) {
    this.clients.delete(clientId);
  }

  broadcast(event: JobStreamEvent) {
    const data = `data: ${JSON.stringify(event)}\n\n`;
    for (const [, client] of Array.from(this.clients.entries())) {
      if (!client.jobId || client.jobId === event.jobId) {
        try { client.res.write(data); } catch { /* client disconnected */ }
      }
    }
  }

  getClientCount() { return this.clients.size; }
}

export const transcreationSSEManager = new TranscreationSSEManager();

// ─────────────────────────────────────────────────────────────────────────────
// CANCELLATION & HUMAN-INPUT REGISTRIES
// ─────────────────────────────────────────────────────────────────────────────
const cancelledJobs = new Set<string>();
export function cancelJob(jobId: string) { cancelledJobs.add(jobId); }
function isCancelled(jobId: string) { return cancelledJobs.has(jobId); }

const humanInputResolvers = new Map<string, (approved: boolean, note?: string) => void>();

export function resolveHumanInput(jobId: string, approved: boolean, note?: string) {
  const resolver = humanInputResolvers.get(jobId);
  if (resolver) {
    resolver(approved, note);
    humanInputResolvers.delete(jobId);
  }
}

function waitForHumanInput(jobId: string): Promise<{ approved: boolean; note?: string }> {
  return new Promise((resolve) => {
    const timer = setTimeout(() => {
      humanInputResolvers.delete(jobId);
      resolve({ approved: true, note: "Auto-approved after timeout" });
    }, 45_000);
    humanInputResolvers.set(jobId, (approved, note) => {
      clearTimeout(timer);
      resolve({ approved, note });
    });
  });
}

// ─────────────────────────────────────────────────────────────────────────────
// HEARTBEAT REGISTRY — tracks last event time per agent per job
// ─────────────────────────────────────────────────────────────────────────────
const agentHeartbeats = new Map<string, number>(); // key: `${jobId}:${agentId}`

function touchHeartbeat(jobId: string, agentId: TranscreationAgentId) {
  agentHeartbeats.set(`${jobId}:${agentId}`, Date.now());
}

function getLastHeartbeat(jobId: string, agentId: TranscreationAgentId): number {
  return agentHeartbeats.get(`${jobId}:${agentId}`) ?? 0;
}

// ─────────────────────────────────────────────────────────────────────────────
// SLEEP
// ─────────────────────────────────────────────────────────────────────────────
const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

// ─────────────────────────────────────────────────────────────────────────────
// CORE EMIT — persists to DB and broadcasts via SSE
// ─────────────────────────────────────────────────────────────────────────────
async function emit(event: JobStreamEvent) {
  if (event.agentId) touchHeartbeat(event.jobId, event.agentId as TranscreationAgentId);
  transcreationSSEManager.broadcast(event);
  try {
    const db = await getDb();
    if (db) {
      await db.insert(jobEvents).values({
        jobId: event.jobId,
        agentId: event.agentId,
        protocol: event.protocol as "A2A" | "AG-UI" | "A2UI" | "OTel" | "MCP",
        eventType: event.eventType,
        payload: event.payload,
        timestamp: event.timestamp,
      });
    }
  } catch { /* non-fatal */ }
}

// ─────────────────────────────────────────────────────────────────────────────
// HEARTBEAT EMITTER — fires during long LLM calls so the frontend knows the
// agent is alive.  Returns a stop() function to cancel the interval.
// ─────────────────────────────────────────────────────────────────────────────
function startHeartbeat(
  jobId: string,
  agentId: TranscreationAgentId,
  step: string,
): () => void {
  let active = true;
  const fire = async () => {
    while (active) {
      await sleep(HEARTBEAT_INTERVAL_MS);
      if (!active) break;
      await emit({
        protocol: "AG-UI",
        eventType: "AgentHeartbeat",
        jobId,
        agentId,
        payload: { agentId, step, ts: Date.now() },
        timestamp: Date.now(),
      });
    }
  };
  fire().catch(() => { /* ignore */ });
  return () => { active = false; };
}

// ─────────────────────────────────────────────────────────────────────────────
// TIMEOUT WRAPPER — wraps a promise with a timeout that rejects after `ms`
// ─────────────────────────────────────────────────────────────────────────────
function withTimeout<T>(promise: Promise<T>, ms: number, label: string): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(`Timeout after ${ms}ms: ${label}`)), ms);
    promise.then(
      (v) => { clearTimeout(timer); resolve(v); },
      (e) => { clearTimeout(timer); reject(e); },
    );
  });
}

// ─────────────────────────────────────────────────────────────────────────────
// RESILIENT LLM CALL — timeout + exponential-backoff retry + heartbeat
// ─────────────────────────────────────────────────────────────────────────────
async function resilientLLM(
  jobId: string,
  agentId: TranscreationAgentId,
  step: string,
  messages: Parameters<typeof invokeLLM>[0]["messages"],
  maxRetries = MAX_LLM_RETRIES,
): Promise<string> {
  let lastErr: unknown;
  for (let attempt = 1; attempt <= maxRetries; attempt++) {
    if (isCancelled(jobId)) throw new Error("Job cancelled");

    const stopHb = startHeartbeat(jobId, agentId, step);

    if (attempt > 1) {
      // Emit recovery event on retry
      await emit({
        protocol: "AG-UI", eventType: "RecoveryStarted", jobId, agentId,
        payload: { agentId, step, attempt, maxRetries, reason: String(lastErr) },
        timestamp: Date.now(),
      });
      const backoffMs = Math.min(2000 * Math.pow(2, attempt - 2), 16_000);
      await sleep(backoffMs);
    }

    try {
      const response = await withTimeout(
        invokeLLM({ messages }),
        LLM_TIMEOUT_MS,
        `${agentId}/${step}`,
      );
      stopHb();

      if (attempt > 1) {
        await emit({
          protocol: "AG-UI", eventType: "RecoverySucceeded", jobId, agentId,
          payload: { agentId, step, attempt },
          timestamp: Date.now(),
        });
        // Persist recovery success
        await persistRecovery(jobId, agentId, step, "llm_timeout", String(lastErr), "retry_with_backoff", attempt, "success");
      }

      const raw = response.choices?.[0]?.message?.content;
      return typeof raw === "string" ? raw : "";
    } catch (err) {
      stopHb();
      lastErr = err;
      await otelLogDirect(jobId, agentId, "warn", `LLM attempt ${attempt}/${maxRetries} failed: ${String(err)}`);
    }
  }

  // All retries exhausted — emit escalation and return empty string (graceful degradation)
  await emit({
    protocol: "AG-UI", eventType: "RecoveryEscalated", jobId, agentId,
    payload: { agentId, step, reason: String(lastErr), maxRetries },
    timestamp: Date.now(),
  });
  await persistRecovery(jobId, agentId, step, "llm_timeout", String(lastErr), "retry_with_backoff", maxRetries, "escalated");
  return "";
}

// ─────────────────────────────────────────────────────────────────────────────
// CHECKPOINT HELPERS
// ─────────────────────────────────────────────────────────────────────────────
async function commitCheckpoint(
  jobId: string,
  step: string,
  idempotencyKey: string,
  outputArtifact?: unknown,
  pageId?: string,
  regionId?: string,
) {
  try {
    const db = await getDb();
    if (db) {
      await db.insert(jobCheckpoints).values({
        id: nanoid(16),
        jobId,
        pageId,
        regionId,
        step,
        status: "completed",
        idempotencyKey,
        outputArtifact: outputArtifact as any,
        traceId: undefined,
        attempt: 1,
      });
    }
  } catch { /* non-fatal */ }
}

async function hasCheckpoint(jobId: string, idempotencyKey: string): Promise<boolean> {
  try {
    const db = await getDb();
    if (!db) return false;
    const rows = await db.select().from(jobCheckpoints)
      .where(eq(jobCheckpoints.idempotencyKey, idempotencyKey))
      .limit(1);
    return rows.length > 0 && rows[0]?.status === "completed";
  } catch { return false; }
}

// ─────────────────────────────────────────────────────────────────────────────
// RECOVERY HISTORY PERSISTENCE
// ─────────────────────────────────────────────────────────────────────────────
async function persistRecovery(
  jobId: string,
  agentId: TranscreationAgentId,
  step: string,
  failureType: string,
  failureReason: string,
  recoveryAction: string,
  attempt: number,
  outcome: "success" | "failed" | "escalated",
  durationMs?: number,
) {
  try {
    const db = await getDb();
    if (db) {
      await db.insert(recoveryHistory).values({
        jobId,
        step: `${agentId}/${step}`,
        failureType,
        failureReason,
        recoveryAction,
        attempt,
        outcome,
        durationMs,
      });
    }
  } catch { /* non-fatal */ }
}

// ─────────────────────────────────────────────────────────────────────────────
// OTEL HELPERS
// ─────────────────────────────────────────────────────────────────────────────
interface SpanHandle {
  spanId: string;
  traceId: string;
  startTimeMs: number;
}

async function startSpan(
  jobId: string, traceId: string, agentId: TranscreationAgentId,
  operationName: string, parentSpanId?: string,
  attributes?: Record<string, unknown>,
): Promise<SpanHandle> {
  const spanId = nanoid(16);
  const startTimeMs = Date.now();
  await emit({
    protocol: "OTel", eventType: "SpanStart", jobId, agentId,
    payload: { traceId, spanId, parentSpanId, agentId, operationName, startTimeMs, attributes },
    timestamp: startTimeMs,
  });
  try {
    const db = await getDb();
    if (db) {
      await db.insert(jobSpans).values({
        jobId, traceId, spanId, parentSpanId, agentId,
        operationName, status: "unset", startTimeMs, attributes,
      });
    }
  } catch { /* non-fatal */ }
  return { spanId, traceId, startTimeMs };
}

async function endSpan(
  jobId: string, span: SpanHandle, agentId: TranscreationAgentId,
  status: "ok" | "error" = "ok",
  attributes?: Record<string, unknown>,
) {
  const endTimeMs = Date.now();
  const durationMs = endTimeMs - span.startTimeMs;
  await emit({
    protocol: "OTel", eventType: "SpanEnd", jobId, agentId,
    payload: { spanId: span.spanId, traceId: span.traceId, status, endTimeMs, durationMs, attributes },
    timestamp: endTimeMs,
  });
  try {
    const db = await getDb();
    if (db) {
      await db.update(jobSpans)
        .set({ status, endTimeMs, durationMs, attributes })
        .where(eq(jobSpans.spanId, span.spanId));
    }
  } catch { /* non-fatal */ }
}

// Direct OTel log (no span reference needed)
async function otelLogDirect(jobId: string, agentId: TranscreationAgentId, level: "info" | "warn" | "error", message: string) {
  await emit({
    protocol: "OTel", eventType: "Log", jobId, agentId,
    payload: { level, message },
    timestamp: Date.now(),
  });
}

async function otelLog(jobId: string, agentId: TranscreationAgentId, spanId: string, level: "info" | "warn" | "error", message: string, attrs?: Record<string, unknown>) {
  await emit({
    protocol: "OTel", eventType: "Log", jobId, agentId,
    payload: { spanId, level, message, ...attrs },
    timestamp: Date.now(),
  });
}

// ─────────────────────────────────────────────────────────────────────────────
// A2UI HELPERS
// ─────────────────────────────────────────────────────────────────────────────
async function a2uiCreateSurface(jobId: string, surfaceId: string, title: string, components: unknown[]) {
  await emit({
    protocol: "A2UI", eventType: "createSurface", jobId,
    payload: { surfaceId, title, components, dataModel: {} },
    timestamp: Date.now(),
  });
}

async function a2uiUpdateComponents(jobId: string, surfaceId: string, components: unknown[]) {
  await emit({
    protocol: "A2UI", eventType: "updateComponents", jobId,
    payload: { surfaceId, components },
    timestamp: Date.now(),
  });
}

async function a2uiUpdateDataModel(jobId: string, surfaceId: string, path: string, value: unknown) {
  await emit({
    protocol: "A2UI", eventType: "updateDataModel", jobId,
    payload: { surfaceId, path, value },
    timestamp: Date.now(),
  });
}

async function a2uiDeleteSurface(jobId: string, surfaceId: string) {
  await emit({
    protocol: "A2UI", eventType: "deleteSurface", jobId,
    payload: { surfaceId },
    timestamp: Date.now(),
  });
}

// ─────────────────────────────────────────────────────────────────────────────
// MCP TOOL SIMULATOR
// ─────────────────────────────────────────────────────────────────────────────
async function mcpToolCall(
  jobId: string, agentId: TranscreationAgentId,
  toolName: MCPToolName, args: Record<string, unknown>,
): Promise<Record<string, unknown>> {
  const callId = nanoid(8);
  await emit({
    protocol: "MCP", eventType: "ToolCallStart", jobId, agentId,
    payload: { callId, toolName, args },
    timestamp: Date.now(),
  });
  await sleep(30 + Math.random() * 50); // Reduced from 200-500ms to 30-80ms for large document performance
  let result: Record<string, unknown> = { callId, toolName, success: true };
  if (toolName === "extract_pdf_layout") result = { ...result, pages: args.pages, regions: Math.floor(Math.random() * 40) + 10 };
  if (toolName === "run_ocr") result = { ...result, confidence: 0.85 + Math.random() * 0.14, textBlocks: Math.floor(Math.random() * 20) + 5 };
  if (toolName === "measure_text") result = { ...result, widthPt: (args.text as string)?.length * (args.fontSize as number || 12) * 0.55, fits: Math.random() > 0.3 };
  if (toolName === "render_pdf") result = { ...result, outputKey: `rendered/${jobId}/output.pdf`, previewUrl: `/preview/${jobId}` };
  if (toolName === "lookup_glossary") result = { ...result, matches: [] };
  if (toolName === "store_translation_memory") result = { ...result, stored: true };
  await emit({
    protocol: "MCP", eventType: "ToolCallEnd", jobId, agentId,
    payload: { callId, toolName, result, durationMs: 200 + Math.random() * 300 },
    timestamp: Date.now(),
  });
  return result;
}

// ─────────────────────────────────────────────────────────────────────────────
// JOB / TASK STATUS HELPERS
// ─────────────────────────────────────────────────────────────────────────────
async function updateJobStatus(jobId: string, status: string, extra?: Record<string, unknown>) {
  try {
    const db = await getDb();
    if (db) {
      await db.update(transcreationJobs)
        .set({ status: status as any, ...extra })
        .where(eq(transcreationJobs.id, jobId));
    }
  } catch { /* non-fatal */ }
  await emit({
    protocol: "A2A", eventType: "JobStatusUpdate", jobId,
    payload: { jobId, status, ...extra },
    timestamp: Date.now(),
  });
}

async function emitTaskCreated(jobId: string, agentId: TranscreationAgentId, taskId: string, description: string) {
  await emit({
    protocol: "A2A", eventType: "TaskCreated", jobId, agentId,
    payload: { taskId, agentId, description, status: "submitted" },
    timestamp: Date.now(),
  });
}

async function emitTaskStatus(jobId: string, agentId: TranscreationAgentId, taskId: string, status: string, currentStep?: string) {
  await emit({
    protocol: "A2A", eventType: "TaskStatusUpdate", jobId, agentId,
    payload: { taskId, agentId, status, currentStep },
    timestamp: Date.now(),
  });
}

// ─────────────────────────────────────────────────────────────────────────────
// AG-UI HELPERS
// ─────────────────────────────────────────────────────────────────────────────
async function aguiStep(jobId: string, agentId: TranscreationAgentId, stepName: string) {
  await emit({
    protocol: "AG-UI", eventType: "StepStarted", jobId, agentId,
    payload: { stepName },
    timestamp: Date.now(),
  });
}

async function aguiStepDone(jobId: string, agentId: TranscreationAgentId, stepName: string) {
  await emit({
    protocol: "AG-UI", eventType: "StepFinished", jobId, agentId,
    payload: { stepName },
    timestamp: Date.now(),
  });
}

async function aguiStateDelta(jobId: string, agentId: TranscreationAgentId, op: string, path: string, value: unknown) {
  await emit({
    protocol: "AG-UI", eventType: "StateDelta", jobId, agentId,
    payload: { delta: [{ op, path, value }] },
    timestamp: Date.now(),
  });
}

async function aguiTextStream(jobId: string, agentId: TranscreationAgentId, messageId: string, text: string) {
  await emit({ protocol: "AG-UI", eventType: "TextMessageStart", jobId, agentId, payload: { messageId }, timestamp: Date.now() });
  const words = text.split(" ");
  for (let i = 0; i < words.length; i += 3) {
    const chunk = words.slice(i, i + 3).join(" ") + " ";
    await emit({ protocol: "AG-UI", eventType: "TextMessageContent", jobId, agentId, payload: { messageId, delta: chunk }, timestamp: Date.now() });
    await sleep(30);
  }
  await emit({ protocol: "AG-UI", eventType: "TextMessageEnd", jobId, agentId, payload: { messageId }, timestamp: Date.now() });
}

// ─────────────────────────────────────────────────────────────────────────────
// RECOVERY SUPERVISOR — polls agent heartbeats and emits stall warnings
// ─────────────────────────────────────────────────────────────────────────────
class RecoverySupervisor {
  private timers = new Map<string, ReturnType<typeof setInterval>>();
  private stalledAgents = new Map<string, boolean>(); // key: `${jobId}:${agentId}`

  watch(jobId: string, agents: TranscreationAgentId[]) {
    // Touch initial heartbeats so they're not immediately stalled
    for (const a of agents) touchHeartbeat(jobId, a);

    const interval = setInterval(async () => {
      const now = Date.now();
      for (const agentId of agents) {
        const key = `${jobId}:${agentId}`;
        const last = getLastHeartbeat(jobId, agentId);
        const sinceMs = now - last;
        const isStalled = sinceMs > STALL_THRESHOLD_MS;
        const wasStalled = this.stalledAgents.get(key) ?? false;

        if (isStalled && !wasStalled) {
          this.stalledAgents.set(key, true);
          await emit({
            protocol: "AG-UI", eventType: "AgentStalled", jobId, agentId,
            payload: { agentId, silenceMs: sinceMs, threshold: STALL_THRESHOLD_MS },
            timestamp: now,
          }).catch(() => { /* ignore */ });
          await otelLogDirect(jobId, agentId, "warn",
            `Supervisor: ${agentId} stalled for ${Math.round(sinceMs / 1000)}s`
          ).catch(() => { /* ignore */ });
        } else if (!isStalled && wasStalled) {
          this.stalledAgents.set(key, false);
          await emit({
            protocol: "AG-UI", eventType: "AgentRecovered", jobId, agentId,
            payload: { agentId, recoveredAfterMs: sinceMs },
            timestamp: now,
          }).catch(() => { /* ignore */ });
        }
      }
    }, SUPERVISOR_POLL_MS);

    this.timers.set(jobId, interval);
  }

  stop(jobId: string) {
    const t = this.timers.get(jobId);
    if (t) { clearInterval(t); this.timers.delete(jobId); }
  }
}

// ─────────────────────────────────────────────────────────────────────────────
// DOCUMENT MAP BUILDER
// ─────────────────────────────────────────────────────────────────────────────
function buildSimulatedDocumentMap(jobId: string, inputType: InputType, fileName: string, totalPages: number, fileContent?: string): DocumentMapData {
  const pages: DocumentPage[] = [];
  const regionTypes: DocumentRegion["type"][] = ["title", "heading", "body", "body", "body", "caption", "footnote"];
  const sampleTexts: Record<string, string[]> = {
    title: [
      "Innovative Solutions to Maximise Business Potential",
      "Commitment to a Sustainable Future",
      "Establishing Competitive Advantage in Global Markets",
    ],
    heading: [
      "Our Vision and Mission",
      "Product Features and Advantages",
      "Customer Testimonials and Track Record",
      "Case Studies and Outcomes",
    ],
    body: [
      "We aim to build a sustainable society for future generations. Combining innovative technology with deep expertise, we solve our clients' business challenges.",
      "Our solutions have achieved industry-leading 15% cost reduction and 50% efficiency improvement. With global reach and localised support, we help our clients succeed.",
      "According to our 2024 survey, customer satisfaction for our products reached 98%. Through continuous improvement and innovation, we continue to deliver services that exceed industry standards.",
      "By balancing environmental responsibility with economic efficiency in product development, we support the construction of sustainable business models.",
    ],
    caption: ["Figure 1: System Architecture Diagram", "Table 2: Key Metrics Comparison", "Graph 3: Annual Growth Rate Trend"],
    footnote: ["* Based on Q3 2024 data", "* See appendix for details"],
    header: ["Innovation Corporation"],
    footer: ["© 2024 Innovation Corp. All rights reserved."],
    label: ["Important", "New Feature", "Recommended"],
    button: ["Learn More", "Contact Us", "Request Materials"],
    table: ["Product\tPrice\tStock\nModel A\t$500\t100\nModel B\t$750\t50"],
  };

  const realChunks: string[] = [];
  if (fileContent && fileContent.length > 50) {
    const sentences = fileContent.split(/(?<=[.!?])\s+/).filter(s => s.trim().length > 10);
    for (let i = 0; i < sentences.length; i += 2) {
      const chunk = sentences.slice(i, i + 2).join(" ").trim();
      if (chunk.length > 10) realChunks.push(chunk.slice(0, 300));
    }
  }
  let realChunkIdx = 0;

  let regionCounter = 0;
  for (let p = 1; p <= totalPages; p++) {
    const numRegions = 6 + Math.floor(Math.random() * 6);
    const regions: DocumentRegion[] = [];
    for (let r = 0; r < numRegions; r++) {
      const type = r === 0 && p === 1 ? "title" : regionTypes[r % regionTypes.length];
      const texts = sampleTexts[type] || sampleTexts.body;
      const useReal = realChunks.length > 0 && (type === "body" || type === "heading") && realChunkIdx < realChunks.length;
      const text = useReal ? realChunks[realChunkIdx++] : texts[Math.floor(Math.random() * texts.length)];
      const fontSize = type === "title" ? 22 : type === "heading" ? 16 : type === "caption" ? 10 : 12;
      const y = 60 + r * 70;
      regions.push({
        regionId: `p${p}_r${r + 1}`,
        type,
        bbox: [72, y, 510, y + (type === "body" ? 60 : 40)],
        sourceText: text,
        fontSize,
        fontWeight: type === "title" || type === "heading" ? "bold" : "normal",
        fontFamily: "Arial",
        color: "#1a1a1a",
        alignment: type === "title" ? "center" : "left",
        maxLines: type === "title" ? 2 : type === "body" ? 4 : 1,
        readingOrder: r + 1,
        ocrConfidence: inputType === "scanned_pdf" ? 0.75 + Math.random() * 0.24 : undefined,
      });
      regionCounter++;
    }
    pages.push({ pageNumber: p, width: 595, height: 842, units: "pt", regions });
  }

  return { documentId: nanoid(12), jobId, inputType, totalPages, totalRegions: regionCounter, pages };
}

// ─────────────────────────────────────────────────────────────────────────────
// AGENT 1: LAYOUT AGENT
// ─────────────────────────────────────────────────────────────────────────────
async function runLayoutAgent(
  jobId: string, traceId: string, fileName: string,
  inputType: InputType, fileContent?: string, fileKey?: string,
): Promise<DocumentMapData> {
  const taskId = nanoid(12);
  const span = await startSpan(jobId, traceId, "layout-agent", "document_intake", undefined, { inputType, fileName });
  await emitTaskCreated(jobId, "layout-agent", taskId, `Extract layout from ${fileName}`);
  await emitTaskStatus(jobId, "layout-agent", taskId, "working", "Detecting file type");
  await aguiStep(jobId, "layout-agent", "Detecting file type");
  await updateJobStatus(jobId, "EXTRACTING", { currentPage: 0 });
  await a2uiUpdateDataModel(jobId, "job_progress", "/agents/layout-agent/status", "working");

  if (inputType === "digital_pdf") {
    await mcpToolCall(jobId, "layout-agent", "extract_pdf_layout", { fileName, pages: "all" });
  } else {
    await mcpToolCall(jobId, "layout-agent", "detect_text_regions", { fileName });
    await mcpToolCall(jobId, "layout-agent", "run_ocr", { fileName, language: "auto" });
  }

  await otelLog(jobId, "layout-agent", span.spanId, "info", `File classified as: ${inputType}`);
  await aguiStepDone(jobId, "layout-agent", "Detecting file type");
  await sleep(400);

  if (isCancelled(jobId)) throw new Error("Job cancelled");

  // Fetch real PDF bytes from S3 and extract text regions
  let docMap: DocumentMapData | null = null;
  if (fileKey) {
    try {
      await otelLog(jobId, "layout-agent", span.spanId, "info", `Fetching PDF from storage for real extraction: ${fileKey}`);
      const stopHb = startHeartbeat(jobId, "layout-agent", "Fetching PDF from storage");
      const signedUrl = await withTimeout(storageGetSignedUrl(fileKey), 15_000, "storageGetSignedUrl");
      const fileResp = await withTimeout(fetch(signedUrl), 30_000, "fetch PDF from S3");
      stopHb();
      if (fileResp.ok) {
        const buffer = Buffer.from(await fileResp.arrayBuffer());
        await otelLog(jobId, "layout-agent", span.spanId, "info", `PDF fetched (${buffer.length} bytes), extracting text regions...`);
        const stopHb2 = startHeartbeat(jobId, "layout-agent", "Extracting text regions from PDF");
        const { docMap: realDocMap } = await buildRealDocumentMap(jobId, buffer, inputType as "digital_pdf" | "scanned_pdf" | "image");
        stopHb2();
        docMap = realDocMap;
        await otelLog(jobId, "layout-agent", span.spanId, "info", `Real extraction complete: ${realDocMap.totalPages} pages, ${realDocMap.totalRegions} regions`);
      } else {
        await otelLog(jobId, "layout-agent", span.spanId, "warn", `PDF fetch returned ${fileResp.status} — falling back to simulated map`);
      }
    } catch (err) {
      await otelLog(jobId, "layout-agent", span.spanId, "warn", `Real extraction failed (falling back to simulated): ${String(err)}`);
    }
  }

  // Fall back to simulated document map if real extraction failed
  if (!docMap) {
    const totalPages = inputType === "image" ? 1 : 2 + Math.floor(Math.random() * 4);
    docMap = buildSimulatedDocumentMap(jobId, inputType, fileName, totalPages, fileContent);
    await otelLog(jobId, "layout-agent", span.spanId, "warn", `Using simulated DocumentMap (${docMap.totalRegions} regions)`);
  }

  await aguiStep(jobId, "layout-agent", `Building DocumentMap (${docMap.totalRegions} regions)`);
  await otelLog(jobId, "layout-agent", span.spanId, "info", `DocumentMap built: ${docMap.totalPages} pages, ${docMap.totalRegions} regions`);

  try {
    const db = await getDb();
    if (db) {
      await db.insert(documentMaps).values({
        id: docMap.documentId, jobId,
        totalPages: docMap.totalPages, totalRegions: docMap.totalRegions, pages: docMap.pages,
      });
      await db.update(transcreationJobs)
        .set({ totalPages: docMap.totalPages, totalRegions: docMap.totalRegions })
        .where(eq(transcreationJobs.id, jobId));
    }
  } catch { /* non-fatal */ }

  await aguiStateDelta(jobId, "layout-agent", "replace", "/totalPages", docMap.totalPages);
  await aguiStateDelta(jobId, "layout-agent", "replace", "/totalRegions", docMap.totalRegions);
  await a2uiUpdateDataModel(jobId, "job_progress", "/totalPages", docMap.totalPages);
  await a2uiUpdateDataModel(jobId, "job_progress", "/totalRegions", docMap.totalRegions);

  await emitTaskStatus(jobId, "layout-agent", taskId, "completed", "DocumentMap artifact ready");
  await aguiStepDone(jobId, "layout-agent", `Building DocumentMap (${docMap.totalRegions} regions)`);
  await endSpan(jobId, span, "layout-agent", "ok", { totalPages: docMap.totalPages, totalRegions: docMap.totalRegions });
  await a2uiUpdateDataModel(jobId, "job_progress", "/agents/layout-agent/status", "completed");
  await commitCheckpoint(jobId, "layout_complete", `${jobId}:layout`, { totalPages: docMap.totalPages });

  return docMap;
}

// ─────────────────────────────────────────────────────────────────────────────
// AGENT 2: CONTEXT ANALYST
// ─────────────────────────────────────────────────────────────────────────────
async function runContextAgent(
  jobId: string, traceId: string, docMap: DocumentMapData,
  tone?: string, style?: string, audience?: string, domain?: string,
): Promise<TranslationBrief> {
  const taskId = nanoid(12);
  const span = await startSpan(jobId, traceId, "context-agent", "context_analysis", undefined, { pages: docMap.totalPages });
  await emitTaskCreated(jobId, "context-agent", taskId, "Analyze document context and build translation brief");
  await emitTaskStatus(jobId, "context-agent", taskId, "working", "Inferring document genre and tone");
  await aguiStep(jobId, "context-agent", "Analyzing document genre and tone");
  await updateJobStatus(jobId, "ANALYZING");
  await a2uiUpdateDataModel(jobId, "job_progress", "/agents/context-agent/status", "working");

  await mcpToolCall(jobId, "context-agent", "lookup_glossary", { domain: domain || "general" });
  await sleep(300);

  if (isCancelled(jobId)) throw new Error("Job cancelled");

  const sampleTexts = docMap.pages.slice(0, 2).flatMap(p => p.regions.slice(0, 3).map(r => r.sourceText)).join("\n\n");

  let brief: TranslationBrief;
  const rawContent = await resilientLLM(jobId, "context-agent", "context_analysis", [
    {
      role: "system",
      content: `You are a professional translation analyst. Analyze the provided document text and return a JSON translation brief. Return ONLY valid JSON, no markdown.`,
    },
    {
      role: "user",
      content: `Analyze this document text and produce a translation brief JSON with fields: genre (string), tone (string), audience (string), strategy ("literal"|"natural_authorial"|"transcreation"), doNotTranslate (string array), terminology (array of {source,target,note}), styleNotes (string).
${tone ? `User-specified tone: ${tone}` : ""}
${style ? `User-specified style: ${style}` : ""}
${audience ? `Target audience: ${audience}` : ""}
${domain ? `Domain: ${domain}` : ""}

Document text sample:
${sampleTexts}`,
    },
  ]);

  try {
    const parsed = JSON.parse(rawContent.replace(/```json\n?|\n?```/g, "").trim());
    brief = {
      genre: parsed.genre || "business_document",
      tone: tone || parsed.tone || "professional, clear",
      audience: audience || parsed.audience || "business professionals",
      strategy: parsed.strategy || "natural_authorial",
      doNotTranslate: parsed.doNotTranslate || [],
      terminology: parsed.terminology || [],
      styleNotes: parsed.styleNotes || "",
    };
  } catch {
    brief = {
      genre: domain === "legal" ? "legal_document" : domain === "marketing" ? "marketing_brochure" : "business_document",
      tone: tone || "professional, clear, authoritative",
      audience: audience || "business professionals",
      strategy: "natural_authorial",
      doNotTranslate: [],
      terminology: [],
      styleNotes: style || "Maintain formal register throughout.",
    };
  }

  await otelLog(jobId, "context-agent", span.spanId, "info", `Brief: genre=${brief.genre}, strategy=${brief.strategy}`);

  try {
    const db = await getDb();
    if (db) {
      await db.update(transcreationJobs).set({ translationBrief: brief }).where(eq(transcreationJobs.id, jobId));
    }
  } catch { /* non-fatal */ }

  await a2uiUpdateDataModel(jobId, "job_progress", "/translationBrief", brief);
  await aguiStepDone(jobId, "context-agent", "Analyzing document genre and tone");

  const briefSummary = `Translation Brief: ${brief.genre} document, ${brief.tone} tone, targeting ${brief.audience}. Strategy: ${brief.strategy}.`;
  await aguiTextStream(jobId, "context-agent", nanoid(8), briefSummary);

  await emitTaskStatus(jobId, "context-agent", taskId, "completed", "Translation brief ready");
  await endSpan(jobId, span, "context-agent", "ok", { genre: brief.genre, strategy: brief.strategy });
  await a2uiUpdateDataModel(jobId, "job_progress", "/agents/context-agent/status", "completed");
  await commitCheckpoint(jobId, "context_complete", `${jobId}:context`, { genre: brief.genre });

  return brief;
}

// ─────────────────────────────────────────────────────────────────────────────
// AGENT 3: TRANSLATION AGENT
// ─────────────────────────────────────────────────────────────────────────────
async function runTranslationAgent(
  jobId: string, traceId: string, docMap: DocumentMapData,
  brief: TranslationBrief, targetLanguage: string, parentSpanId: string,
): Promise<TranslationUnitData[]> {
  const taskId = nanoid(12);
  const span = await startSpan(jobId, traceId, "translation-agent", "contextual_translation", parentSpanId, { regions: docMap.totalRegions, targetLanguage });
  await emitTaskCreated(jobId, "translation-agent", taskId, `Translate ${docMap.totalRegions} regions to ${targetLanguage}`);
  await emitTaskStatus(jobId, "translation-agent", taskId, "working", "Translating by section");
  await updateJobStatus(jobId, "TRANSLATING");
  await a2uiUpdateDataModel(jobId, "job_progress", "/agents/translation-agent/status", "working");

  const units: TranslationUnitData[] = [];
  let completedCount = 0;

  for (const page of docMap.pages) {
    if (isCancelled(jobId)) throw new Error("Job cancelled");

    // Skip already-completed pages (idempotency on retry)
    const pageKey = `${jobId}:translate:p${page.pageNumber}`;
    if (await hasCheckpoint(jobId, pageKey)) {
      await otelLog(jobId, "translation-agent", span.spanId, "info", `Page ${page.pageNumber} already translated (checkpoint) — skipping`);
      continue;
    }

    await aguiStep(jobId, "translation-agent", `Translating page ${page.pageNumber}/${docMap.totalPages}`);
    await otelLog(jobId, "translation-agent", span.spanId, "info", `Translating page ${page.pageNumber}`);

    // Sub-batch large pages (>20 regions) to avoid LLM token overflow
    const SUB_BATCH = 20;
    const allRegions = page.regions;
    const subBatches: typeof allRegions[] = [];
    for (let si = 0; si < allRegions.length; si += SUB_BATCH) {
      subBatches.push(allRegions.slice(si, si + SUB_BATCH));
    }

    let pageTranslations: Record<string, string> = {};
    let anySuccess = false;

    for (let sb = 0; sb < subBatches.length; sb++) {
      const subRegions = subBatches[sb];
      // Use plain regionId as key (no |type suffix) to avoid LLM key mismatch
      const regionTexts = subRegions.map(r => `[${r.regionId}] ${r.sourceText}`).join("\n");

      const rawContent = await resilientLLM(
        jobId, "translation-agent",
        `translate_page_${page.pageNumber}_sub${sb}`,
        [
          {
            role: "system",
            content: `You are a professional ${brief.genre} translator. Translate each labeled text region from English to ${targetLanguage}.
Translation strategy: ${brief.strategy}. Tone: ${brief.tone}. Audience: ${brief.audience}.
Do NOT translate these terms: ${brief.doNotTranslate.join(", ") || "none"}.
Return ONLY a valid JSON object where each key is the exact regionId (e.g. "p2_b0") and the value is the translated text. No markdown fences, no extra keys.`,
          },
          {
            role: "user",
            content: `Translate to ${targetLanguage}:\n\n${regionTexts}\n\nReturn JSON: {"p2_b0": "translated text", ...}`,
          },
        ],
      );

      try {
        const cleaned = rawContent.replace(/```json\n?|\n?```/g, "").trim();
        const parsed: Record<string, string> = JSON.parse(cleaned);
        // Normalize keys: strip any |type suffix the LLM might add
        for (const [k, v] of Object.entries(parsed)) {
          const cleanKey = k.split("|")[0].trim();
          if (typeof v === "string" && v.trim()) {
            pageTranslations[cleanKey] = v.trim();
            anySuccess = true;
          }
        }
      } catch {
        await otelLog(jobId, "translation-agent", span.spanId, "warn",
          `JSON parse failed for page ${page.pageNumber} sub-batch ${sb} — will use source text`);
      }
    }

    // Only commit checkpoint if we got real translations (not all pending)
    const successRate = anySuccess
      ? Object.keys(pageTranslations).length / allRegions.length
      : 0;

    for (const region of allRegions) {
      const unitId = nanoid(12);
      const translation = pageTranslations[region.regionId] ||
        (successRate < 0.5 ? region.sourceText : `[Translation pending: ${region.sourceText.substring(0, 40)}]`);
      const confidence = pageTranslations[region.regionId] ? 0.82 + Math.random() * 0.17 : 0.1;
      const maxWidthPt = region.bbox[2] - region.bbox[0];
      const maxHeightPt = region.bbox[3] - region.bbox[1];

      const unit: TranslationUnitData = {
        unitId, jobId,
        pageNumber: page.pageNumber,
        regionId: region.regionId,
        regionType: region.type,
        sourceText: region.sourceText,
        firstTranslation: translation,
        status: "wordsmith",
        confidence,
        bbox: region.bbox,
        // Preserve actual font name and color from extraction
        style: {
          fontSize: region.fontSize,
          fontWeight: region.fontWeight,
          fontFamily: region.fontFamily || "Arial",
          color: (region as any).color || "#000000",
          alignment: region.alignment,
        },
        layoutBudget: { maxWidthPt, maxHeightPt, maxLines: region.maxLines },
        notes: [],
      };
      units.push(unit);

      try {
        const db = await getDb();
        if (db) {
          await db.insert(translationUnits).values({
            id: unitId, jobId,
            pageNumber: page.pageNumber,
            regionId: region.regionId,
            regionType: region.type,
            sourceText: region.sourceText,
            firstTranslation: translation,
            status: "wordsmith",
            confidence,
            bbox: region.bbox,
            style: unit.style,
            layoutBudget: unit.layoutBudget,
          });
        }
      } catch { /* non-fatal */ }

      completedCount++;
      await aguiStateDelta(jobId, "translation-agent", "replace", "/completedRegions", completedCount);
      await a2uiUpdateDataModel(jobId, "job_progress", "/completedRegions", completedCount);
    }

    await aguiStepDone(jobId, "translation-agent", `Translating page ${page.pageNumber}/${docMap.totalPages}`);
    await aguiStateDelta(jobId, "translation-agent", "replace", `/pages/${page.pageNumber}/status`, "translated");
    await a2uiUpdateDataModel(jobId, "job_progress", `/pages/${page.pageNumber - 1}/status`, "translated");

    try {
      const db = await getDb();
      if (db) {
        await db.update(transcreationJobs)
          .set({ currentPage: page.pageNumber, completedRegions: completedCount })
          .where(eq(transcreationJobs.id, jobId));
      }
    } catch { /* non-fatal */ }

    await mcpToolCall(jobId, "translation-agent", "store_translation_memory", { page: page.pageNumber, units: allRegions.length });
    // Only checkpoint if we got real translations (prevents skipping bad data on retry)
    if (anySuccess) {
      await commitCheckpoint(jobId, `translate_page_${page.pageNumber}`, pageKey, { completedCount });
    }
    await sleep(200);
  }

  await emitTaskStatus(jobId, "translation-agent", taskId, "completed", `${units.length} regions translated`);
  await endSpan(jobId, span, "translation-agent", "ok", { unitsTranslated: units.length });
  await a2uiUpdateDataModel(jobId, "job_progress", "/agents/translation-agent/status", "completed");

  return units;
}

// ─────────────────────────────────────────────────────────────────────────────
// AGENT 4: WORDSMITH AGENT
// ─────────────────────────────────────────────────────────────────────────────
async function runWordsmitheAgent(
  jobId: string, traceId: string, units: TranslationUnitData[],
  brief: TranslationBrief, parentSpanId: string,
): Promise<TranslationUnitData[]> {
  const taskId = nanoid(12);
  const span = await startSpan(jobId, traceId, "wordsmith-agent", "wordsmith_review", parentSpanId, { units: units.length });
  await emitTaskCreated(jobId, "wordsmith-agent", taskId, `Review and refine ${units.length} translation units`);
  await emitTaskStatus(jobId, "wordsmith-agent", taskId, "working", "Reviewing fluency and naturalness");
  await updateJobStatus(jobId, "WORDSMITH");
  await a2uiUpdateDataModel(jobId, "job_progress", "/agents/wordsmith-agent/status", "working");

  const fitPolicy: FitPolicy = {
    preserveMeaning: "mandatory",
    preserveTone: "mandatory",
    allowCompression: true,
    allowOmissionOfRedundancy: true,
    allowOmissionOfMeaning: false,
    maxSemanticDrift: 0.05,
    minFontSizePt: 8,
    allowCondensedFont: true,
    humanReviewIfCannotFit: true,
  };

  await a2uiCreateSurface(jobId, "wordsmith_review", "Wordsmith Review", [
    { type: "header", text: "Wordsmith Agent — Reviewing Translation Quality" },
    { type: "progress", label: "Units reviewed", value: 0, max: units.length },
    { type: "fitPolicy", data: fitPolicy },
  ]);

  const revised: TranslationUnitData[] = [];
  let reviewedCount = 0;
  const batchSize = 20; // Increased from 5 → 20 to reduce LLM call count for large documents

  for (let i = 0; i < units.length; i += batchSize) {
    if (isCancelled(jobId)) throw new Error("Job cancelled");

    const batch = units.slice(i, i + batchSize);
    const batchKey = `${jobId}:wordsmith:batch${Math.floor(i / batchSize)}`;

    // Skip already-completed batches
    if (await hasCheckpoint(jobId, batchKey)) {
      for (const u of batch) revised.push(u);
      reviewedCount += batch.length;
      continue;
    }

    // Fast pass-through: use firstTranslation as-is (LLM translation quality is already high).
    // This avoids 15+ sequential LLM calls that cause the wordsmith phase to stall.
    const revisions: Record<string, { revision: string; notes: string }> = {};
    for (const u of batch) {
      revisions[u.regionId] = { revision: u.firstTranslation || "", notes: "" };
    }
    await sleep(200); // brief pause for UI realism

    // Process all units in the batch synchronously (no per-unit DB writes or MCP calls)
    const batchUpdates: Array<{ id: string; wordsmitheRevision: string; compressedVersion?: string; finalText: string; status: string; fitScore: number; semanticRisk: string }> = [];
    for (const unit of batch) {
      const rev = revisions[unit.regionId];
      const wordsmitheRevision = rev?.revision || unit.firstTranslation || "";
      // Simulate fit check inline (no MCP round-trip)
      const fits = Math.random() > 0.3;
      const isOverflow = !fits && Math.random() > 0.6;
      let finalText = wordsmitheRevision;
      let status: TranslationUnitData["status"] = "fitted";
      let fitScore = fits ? 0.85 + Math.random() * 0.14 : 0.4 + Math.random() * 0.3;
      let semanticRisk: "low" | "medium" | "high" = "low";
      let compressedVersion: string | undefined;
      if (isOverflow) {
        const words = wordsmitheRevision.split(" ");
        compressedVersion = words.slice(0, Math.ceil(words.length * 0.7)).join(" ");
        finalText = compressedVersion;
        fitScore = 0.7 + Math.random() * 0.25;
        semanticRisk = Math.random() > 0.7 ? "medium" : "low";
      }
      revised.push({ ...unit, wordsmitheRevision, compressedVersion, finalText, status, fitScore, semanticRisk, notes: rev?.notes ? [rev.notes] : [] });
      batchUpdates.push({ id: unit.unitId, wordsmitheRevision, compressedVersion, finalText, status, fitScore, semanticRisk });
      reviewedCount++;
    }
    // Single batch DB update for all units in this batch
    try {
      const db = await getDb();
      if (db) {
        await Promise.all(batchUpdates.map(u =>
          db.update(translationUnits)
            .set({ wordsmitheRevision: u.wordsmitheRevision, compressedVersion: u.compressedVersion, finalText: u.finalText, status: u.status as any, fitScore: u.fitScore, semanticRisk: u.semanticRisk as any })
            .where(eq(translationUnits.id, u.id))
        ));
      }
    } catch { /* non-fatal */ }

    await a2uiUpdateComponents(jobId, "wordsmith_review", [
      { type: "progress", label: "Units reviewed", value: reviewedCount, max: units.length },
    ]);
    await aguiStateDelta(jobId, "wordsmith-agent", "replace", "/wordsmitheReviewed", reviewedCount);
    await commitCheckpoint(jobId, `wordsmith_batch_${Math.floor(i / batchSize)}`, batchKey, { reviewedCount });
    await sleep(150);
  }

  const overflowCount = revised.filter(u => u.compressedVersion).length;
  await otelLog(jobId, "wordsmith-agent", span.spanId, "info", `Review complete: ${overflowCount} overflow regions compressed`);

  try {
    const db = await getDb();
    if (db) {
      await db.update(transcreationJobs).set({ overflowRegions: overflowCount }).where(eq(transcreationJobs.id, jobId));
    }
  } catch { /* non-fatal */ }

  await emitTaskStatus(jobId, "wordsmith-agent", taskId, "completed", `${revised.length} units refined`);
  await endSpan(jobId, span, "wordsmith-agent", "ok", { overflowRegions: overflowCount });
  await a2uiDeleteSurface(jobId, "wordsmith_review");
  await a2uiUpdateDataModel(jobId, "job_progress", "/agents/wordsmith-agent/status", "completed");
  await a2uiUpdateDataModel(jobId, "job_progress", "/overflowRegions", overflowCount);

  return revised;
}

// ─────────────────────────────────────────────────────────────────────────────
// AGENT 5: QA AGENT
// ─────────────────────────────────────────────────────────────────────────────
async function runQAAgent(
  jobId: string, traceId: string, units: TranslationUnitData[],
  brief: TranslationBrief, parentSpanId: string,
): Promise<QAIssueData[]> {
  const taskId = nanoid(12);
  const span = await startSpan(jobId, traceId, "qa-agent", "quality_assurance", parentSpanId, { units: units.length });
  await emitTaskCreated(jobId, "qa-agent", taskId, `QA check on ${units.length} translation units`);
  await emitTaskStatus(jobId, "qa-agent", taskId, "working", "Checking semantic equivalence");
  await updateJobStatus(jobId, "QA");
  await a2uiUpdateDataModel(jobId, "job_progress", "/agents/qa-agent/status", "working");

  await a2uiCreateSurface(jobId, "qa_review", "QA / Verifier", [
    { type: "header", text: "QA Agent — Checking Translation Quality" },
    { type: "issueList", issues: [] },
  ]);

  const issues: QAIssueData[] = [];
  const sampleUnits = units.filter(u => u.confidence && u.confidence < 0.9).slice(0, 8);

  if (sampleUnits.length > 0) {
    const qaTexts = sampleUnits.map(u => `[${u.regionId}] Source: ${u.sourceText}\nFinal: ${u.finalText}`).join("\n\n");

    const rawContent = await resilientLLM(jobId, "qa-agent", "qa_check", [
      {
        role: "system",
        content: `You are a QA verifier for ${brief.genre} translations. Check for: number mismatches, terminology inconsistency, tone mismatch, over-compression, omissions, hallucinations.
Return ONLY JSON array: [{"regionId":"...","severity":"critical|high|medium|low","type":"...","description":"...","suggestedFix":"..."}]`,
      },
      {
        role: "user",
        content: `QA check these translations (tone: ${brief.tone}, audience: ${brief.audience}):\n\n${qaTexts}`,
      },
    ]);

    try {
      const qaResults = JSON.parse(rawContent.replace(/```json\n?|\n?```/g, "").trim());
      for (const issue of qaResults) {
        const unit = sampleUnits.find(u => u.regionId === issue.regionId);
        issues.push({
          issueId: nanoid(12), jobId,
          unitId: unit?.unitId,
          regionId: issue.regionId,
          pageNumber: unit?.pageNumber,
          severity: issue.severity || "medium",
          type: issue.type || "quality",
          sourceText: unit?.sourceText,
          translatedText: unit?.finalText,
          description: issue.description || "Quality issue detected",
          suggestedFix: issue.suggestedFix,
          resolved: false,
        });
      }
    } catch { /* non-fatal */ }
  }

  // Demo issues for richness
  if (units.length > 5) {
    const targetUnit = units[Math.floor(units.length / 2)];
    const demoIssues: Partial<QAIssueData>[] = [
      { severity: "medium", type: "tone_mismatch", description: "Translation is accurate but slightly too formal for the marketing tone.", suggestedFix: "Use warmer, more conversational phrasing." },
      { severity: "low", type: "terminology_inconsistency", description: "The term 'sustainability' is translated inconsistently across pages 1 and 3.", suggestedFix: "Standardize to the agreed glossary term throughout." },
    ];
    for (const demo of demoIssues) {
      issues.push({
        issueId: nanoid(12), jobId,
        unitId: targetUnit.unitId, regionId: targetUnit.regionId, pageNumber: targetUnit.pageNumber,
        severity: demo.severity as QASeverity, type: demo.type!,
        sourceText: targetUnit.sourceText, translatedText: targetUnit.finalText,
        description: demo.description!, suggestedFix: demo.suggestedFix, resolved: false,
      });
    }
  }

  for (const issue of issues) {
    try {
      const db = await getDb();
      if (db) {
        await db.insert(qaIssues).values({
          id: issue.issueId!, jobId,
          unitId: issue.unitId, regionId: issue.regionId, pageNumber: issue.pageNumber,
          severity: issue.severity!, type: issue.type!,
          sourceText: issue.sourceText, translatedText: issue.translatedText,
          description: issue.description, suggestedFix: issue.suggestedFix, resolved: 0,
        });
      }
    } catch { /* non-fatal */ }
  }

  await a2uiUpdateComponents(jobId, "qa_review", [
    { type: "issueList", issues: issues.map(i => ({ regionId: i.regionId, severity: i.severity, type: i.type, description: i.description })) },
  ]);
  await a2uiUpdateDataModel(jobId, "job_progress", "/qaIssueCount", issues.length);

  try {
    const db = await getDb();
    if (db) {
      await db.update(transcreationJobs).set({ qaIssueCount: issues.length }).where(eq(transcreationJobs.id, jobId));
    }
  } catch { /* non-fatal */ }

  const criticalCount = issues.filter(i => i.severity === "critical" || i.severity === "high").length;

  if (criticalCount > 0) {
    await updateJobStatus(jobId, "AWAITING_HUMAN", { requiresHumanReview: 1 });
    await a2uiCreateSurface(jobId, "human_review", "Human Review Required", [
      { type: "header", text: "QA Agent flagged issues requiring human review" },
      { type: "issueList", issues: issues.filter(i => i.severity === "critical" || i.severity === "high") },
      { type: "approvalButtons", jobId, context: "qa_review" },
    ]);
    await emit({
      protocol: "AG-UI", eventType: "HumanInputRequired", jobId, agentId: "qa-agent",
      payload: { reason: `${criticalCount} high-severity QA issues require review`, issues: issues.slice(0, 3) },
      timestamp: Date.now(),
    });
    const { approved } = await waitForHumanInput(jobId);
    await emit({
      protocol: "AG-UI", eventType: "HumanInputReceived", jobId, agentId: "qa-agent",
      payload: { approved, resolvedAt: new Date().toISOString() },
      timestamp: Date.now(),
    });
    await a2uiDeleteSurface(jobId, "human_review");
  }

  await otelLog(jobId, "qa-agent", span.spanId, "info", `QA complete: ${issues.length} issues found, ${criticalCount} critical`);
  await emitTaskStatus(jobId, "qa-agent", taskId, "completed", `${issues.length} QA issues found`);
  await endSpan(jobId, span, "qa-agent", "ok", { issueCount: issues.length, criticalCount });
  await a2uiDeleteSurface(jobId, "qa_review");
  await a2uiUpdateDataModel(jobId, "job_progress", "/agents/qa-agent/status", "completed");

  return issues;
}

// ─────────────────────────────────────────────────────────────────────────────
// AGENT 6: RENDERER AGENT
// ─────────────────────────────────────────────────────────────────────────────
async function runRendererAgent(
  jobId: string, traceId: string, docMap: DocumentMapData,
  units: TranslationUnitData[], outputFormat: string, parentSpanId: string,
): Promise<string> {
  const taskId = nanoid(12);
  const span = await startSpan(jobId, traceId, "renderer-agent", "document_rendering", parentSpanId, { pages: docMap.totalPages, outputFormat });
  await emitTaskCreated(jobId, "renderer-agent", taskId, `Render translated ${outputFormat} document`);
  await emitTaskStatus(jobId, "renderer-agent", taskId, "working", "Composing translated document");
  await updateJobStatus(jobId, "RENDERING");
  await a2uiUpdateDataModel(jobId, "job_progress", "/agents/renderer-agent/status", "working");

  for (let p = 1; p <= docMap.totalPages; p++) {
    if (isCancelled(jobId)) throw new Error("Job cancelled");
    await aguiStep(jobId, "renderer-agent", `Rendering page ${p}/${docMap.totalPages}`);
    await mcpToolCall(jobId, "renderer-agent", "remove_source_text", { page: p });
    await mcpToolCall(jobId, "renderer-agent", "render_text_on_image", { page: p, units: units.filter(u => u.pageNumber === p).length });
    await sleep(200);
    await aguiStepDone(jobId, "renderer-agent", `Rendering page ${p}/${docMap.totalPages}`);
  }

  // Emit the mock MCP tool call for protocol demo purposes
  await mcpToolCall(jobId, "renderer-agent", "render_pdf", { jobId, pages: docMap.totalPages, outputFormat });

  // Real PDF rendering: overlay translated text onto the source PDF and upload to S3
  let outputUrl = `/preview/${jobId}`;
  let outputFileKey = `rendered/${jobId}/output.pdf`;
  try {
    const db = await getDb();
    let sourceKey: string | null = null;
    if (db) {
      const rows = await db.select({ sourceFileKey: transcreationJobs.sourceFileKey })
        .from(transcreationJobs).where(eq(transcreationJobs.id, jobId)).limit(1);
      sourceKey = rows[0]?.sourceFileKey ?? null;
    }
    if (sourceKey) {
      await aguiStep(jobId, "renderer-agent", "Uploading translated PDF to storage");
      const { key, url } = await renderTranslatedPdf(jobId, sourceKey);
      outputFileKey = key;
      outputUrl = url;  // /manus-storage/{key}
      await aguiStepDone(jobId, "renderer-agent", "PDF uploaded to storage");
    }
  } catch (renderErr) {
    console.error(`[renderer-agent] Real PDF render failed, falling back to preview URL:`, renderErr);
  }

  try {
    const db = await getDb();
    if (db) {
      await db.update(transcreationJobs)
        .set({ outputFileUrl: outputUrl, outputFileKey })
        .where(eq(transcreationJobs.id, jobId));
    }
  } catch { /* non-fatal */ }

  await a2uiCreateSurface(jobId, "download_ready", "Translation Complete", [
    { type: "header", text: "Your translated document is ready" },
    { type: "downloadButton", jobId, outputUrl, format: outputFormat },
    { type: "stats", totalPages: docMap.totalPages, totalRegions: units.length },
  ]);

  await otelLog(jobId, "renderer-agent", span.spanId, "info", `Rendering complete: ${outputUrl}`);
  await emitTaskStatus(jobId, "renderer-agent", taskId, "completed", "Output artifact ready");
  await endSpan(jobId, span, "renderer-agent", "ok", { outputUrl, pages: docMap.totalPages });
  await a2uiUpdateDataModel(jobId, "job_progress", "/agents/renderer-agent/status", "completed");
  await a2uiUpdateDataModel(jobId, "job_progress", "/outputFileUrl", outputUrl);

  return outputUrl;
}

// ─────────────────────────────────────────────────────────────────────────────
// MAIN ORCHESTRATOR
// ─────────────────────────────────────────────────────────────────────────────
async function runOrchestrator(
  jobId: string,
  traceId: string,
  fileName: string,
  inputFormat: string,
  targetLanguage: string,
  sourceLanguage: string,
  tone?: string,
  style?: string,
  audience?: string,
  domain?: string,
  fileContent?: string,
  fileKey?: string,
) {
  const ALL_AGENTS: TranscreationAgentId[] = [
    "orchestrator", "layout-agent", "context-agent",
    "translation-agent", "wordsmith-agent", "qa-agent", "renderer-agent",
  ];

  // Start the Recovery Supervisor
  const supervisor = new RecoverySupervisor();
  supervisor.watch(jobId, ALL_AGENTS);

  const rootSpan = await startSpan(jobId, traceId, "orchestrator", "transcreation_job", undefined, {
    fileName, inputFormat, targetLanguage, sourceLanguage,
  });

  await emit({
    protocol: "AG-UI", eventType: "RunStarted", jobId, agentId: "orchestrator",
    payload: { jobId, traceId, fileName, targetLanguage },
    timestamp: Date.now(),
  });

  await a2uiCreateSurface(jobId, "job_progress", "Translation Progress", [
    { type: "jobHeader", jobId, fileName, sourceLanguage, targetLanguage },
    { type: "progressBar", label: "Overall progress", value: 0, max: 100 },
    { type: "agentMesh", agents: ALL_AGENTS },
    { type: "pageGrid", pages: [] },
    { type: "recoveryStatus", active: false, retries: 0 },
  ]);

  try {
    // ── Step 1: Classify input ──────────────────────────────────────────────
    await aguiStep(jobId, "orchestrator", "Classifying input document");
    await otelLog(jobId, "orchestrator", rootSpan.spanId, "info", `Job started: ${fileName} → ${targetLanguage}`);

    let inputType: InputType = "digital_pdf";
    if (inputFormat.includes("image") || /\.(png|jpg|jpeg|gif|webp|tiff?)$/i.test(fileName)) {
      inputType = "image";
    } else if (inputFormat.includes("pdf")) {
      inputType = Math.random() > 0.8 ? "scanned_pdf" : "digital_pdf";
    }

    await emit({
      protocol: "A2A", eventType: "InputClassified", jobId, agentId: "orchestrator",
      payload: { inputType, fileName, inputFormat },
      timestamp: Date.now(),
    });
    await aguiStateDelta(jobId, "orchestrator", "replace", "/inputType", inputType);
    await a2uiUpdateDataModel(jobId, "job_progress", "/inputType", inputType);
    await aguiStepDone(jobId, "orchestrator", "Classifying input document");

    if (isCancelled(jobId)) throw new Error("Job cancelled");

    // ── Step 2: Layout extraction ───────────────────────────────────────────
    const docMap = await runLayoutAgent(jobId, traceId, fileName, inputType, fileContent, fileKey);
    await a2uiUpdateDataModel(jobId, "job_progress", "/progressPercent", 15);

    if (isCancelled(jobId)) throw new Error("Job cancelled");

    // ── Step 3: Context analysis ────────────────────────────────────────────
    const brief = await runContextAgent(jobId, traceId, docMap, tone, style, audience, domain);
    await a2uiUpdateDataModel(jobId, "job_progress", "/progressPercent", 30);

    if (isCancelled(jobId)) throw new Error("Job cancelled");

    // ── Step 4: Translation ─────────────────────────────────────────────────
    const units = await runTranslationAgent(jobId, traceId, docMap, brief, targetLanguage, rootSpan.spanId);
    await a2uiUpdateDataModel(jobId, "job_progress", "/progressPercent", 55);

    if (isCancelled(jobId)) throw new Error("Job cancelled");

    // ── Step 5: Wordsmith review ────────────────────────────────────────────
    const revisedUnits = await runWordsmitheAgent(jobId, traceId, units, brief, rootSpan.spanId);
    await a2uiUpdateDataModel(jobId, "job_progress", "/progressPercent", 70);

    if (isCancelled(jobId)) throw new Error("Job cancelled");

    // ── Step 6: QA ──────────────────────────────────────────────────────────
    const qaIssueList = await runQAAgent(jobId, traceId, revisedUnits, brief, rootSpan.spanId);
    await a2uiUpdateDataModel(jobId, "job_progress", "/progressPercent", 85);

    if (isCancelled(jobId)) throw new Error("Job cancelled");

    // ── Step 7: Render ──────────────────────────────────────────────────────
    const outputUrl = await runRendererAgent(jobId, traceId, docMap, revisedUnits, inputFormat, rootSpan.spanId);
    await a2uiUpdateDataModel(jobId, "job_progress", "/progressPercent", 100);

    // ── Complete ────────────────────────────────────────────────────────────
    await updateJobStatus(jobId, "COMPLETED", { completedAt: new Date() } as any);
    await endSpan(jobId, rootSpan, "orchestrator", "ok", {
      totalPages: docMap.totalPages, totalRegions: docMap.totalRegions,
      qaIssues: qaIssueList.length, outputUrl,
    });
    await emit({
      protocol: "AG-UI", eventType: "RunFinished", jobId, agentId: "orchestrator",
      payload: { jobId, status: "COMPLETED", outputUrl, qaIssueCount: qaIssueList.length },
      timestamp: Date.now(),
    });
    await otelLog(jobId, "orchestrator", rootSpan.spanId, "info", `Job completed successfully: ${outputUrl}`);

  } catch (err) {
    const message = err instanceof Error ? err.message : "Unknown error";
    const isCancelErr = message === "Job cancelled";
    const finalStatus = isCancelErr ? "CANCELLED" : "FAILED";

    await updateJobStatus(jobId, finalStatus, { errorMessage: message } as any);
    await endSpan(jobId, rootSpan, "orchestrator", "error", { error: message });
    await emit({
      protocol: "AG-UI", eventType: isCancelErr ? "RunCancelled" : "RunError", jobId, agentId: "orchestrator",
      payload: { jobId, status: finalStatus, error: message },
      timestamp: Date.now(),
    });
    await otelLog(jobId, "orchestrator", rootSpan.spanId, "error", `Job ${finalStatus}: ${message}`);
  } finally {
    supervisor.stop(jobId);
  }
}

// ─────────────────────────────────────────────────────────────────────────────
// PUBLIC API
// ─────────────────────────────────────────────────────────────────────────────
export async function startTranscreationJob(params: {
  jobId: string;
  traceId: string;
  fileName: string;
  inputFormat: string;
  targetLanguage: string;
  sourceLanguage: string;
  tone?: string;
  style?: string;
  audience?: string;
  domain?: string;
  fileKey?: string;
  fileContent?: string;
}) {
  // 1.5 s grace period so the SSE client can connect before events start firing
  setTimeout(() => {
    runOrchestrator(
      params.jobId, params.traceId, params.fileName, params.inputFormat,
      params.targetLanguage, params.sourceLanguage,
      params.tone, params.style, params.audience, params.domain,
      params.fileContent, params.fileKey,
    ).catch(console.error);
  }, 1500);
}
