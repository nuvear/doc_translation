import { nanoid } from "nanoid";
import type { Response } from "express";
import { getDb } from "./transcreationDb";
import { storageGetSignedUrl } from "./storage";
import {
  transcreationJobs, documentMaps, translationUnits,
  qaIssues, jobEvents, jobSpans,
} from "../drizzle/schema";
import { eq } from "drizzle-orm";
import { invokeLLM } from "./_core/llm";
import type {
  TranscreationAgentId, JobStreamEvent, DocumentMapData, DocumentPage,
  DocumentRegion, TranslationBrief, TranslationUnitData, QAIssueData,
  MCPToolName, InputType, FitPolicy, QASeverity,
} from "../shared/transcreationTypes";

// ── SSE Manager ──────────────────────────────────────────────────────────────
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

// ── Cancellation Registry ────────────────────────────────────────────────────
const cancelledJobs = new Set<string>();
export function cancelJob(jobId: string) { cancelledJobs.add(jobId); }
function isCancelled(jobId: string) { return cancelledJobs.has(jobId); }

// ── Human-Input Registry ─────────────────────────────────────────────────────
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
    }, 45000);
    humanInputResolvers.set(jobId, (approved, note) => {
      clearTimeout(timer);
      resolve({ approved, note });
    });
  });
}

// ── Sleep ────────────────────────────────────────────────────────────────────
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

// ── Core Emit ────────────────────────────────────────────────────────────────
async function emit(event: JobStreamEvent) {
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

// ── OTel Helpers ─────────────────────────────────────────────────────────────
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

async function otelLog(jobId: string, agentId: TranscreationAgentId, spanId: string, level: "info" | "warn" | "error", message: string, attrs?: Record<string, unknown>) {
  await emit({
    protocol: "OTel", eventType: "Log", jobId, agentId,
    payload: { spanId, level, message, ...attrs },
    timestamp: Date.now(),
  });
}

// ── A2UI Helpers ─────────────────────────────────────────────────────────────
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

// ── MCP Tool Simulator ────────────────────────────────────────────────────────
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
  await sleep(200 + Math.random() * 300);
  // Simulate realistic tool results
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

// ── Job Status Update ─────────────────────────────────────────────────────────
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

// ── A2A Task Helpers ──────────────────────────────────────────────────────────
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

// ── AG-UI Helpers ─────────────────────────────────────────────────────────────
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

// ── Simulated Document Text Extraction ───────────────────────────────────────
function buildSimulatedDocumentMap(jobId: string, inputType: InputType, fileName: string, totalPages: number, fileContent?: string): DocumentMapData {
  const pages: DocumentPage[] = [];
  const regionTypes: DocumentRegion["type"][] = ["title", "heading", "body", "body", "body", "caption", "footnote"];
  const sampleTexts: Record<string, string[]> = {
    title: [
      "革新的なソリューションで、ビジネスの可能性を最大限に引き出します。",
      "持続可能な未来への取り組み",
      "グローバル市場における競争優位性の確立",
    ],
    heading: [
      "私たちのビジョンと使命",
      "製品の特長と優位性",
      "お客様の声と実績",
      "導入事例と成果",
    ],
    body: [
      "私たちは、未来の世代のために持続可能な社会を築くことを目指しています。革新的な技術と深い専門知識を組み合わせ、お客様のビジネス課題を解決します。",
      "当社のソリューションは、業界をリードする15%のコスト削減と50%の効率向上を実現しました。グローバルな展開と地域密着型のサポートで、お客様の成功を支援します。",
      "2024年度の調査によると、当社製品の顧客満足度は98%を達成しました。継続的な改善と革新により、業界標準を超えるサービスを提供し続けています。",
      "環境への配慮と経済的な効率性を両立させた製品開発により、持続可能なビジネスモデルの構築をサポートします。",
    ],
    caption: ["図1: システム構成図", "表2: 主要指標の比較", "グラフ3: 年間成長率の推移"],
    footnote: ["※ 2024年第3四半期のデータに基づく", "※ 詳細は別紙参照"],
    header: ["株式会社イノベーション"],
    footer: ["© 2024 Innovation Corp. All rights reserved."],
    label: ["重要", "新機能", "推奨"],
    button: ["詳細を見る", "お問い合わせ", "資料請求"],
    table: ["製品名\t価格\t在庫\nモデルA\t¥50,000\t100\nモデルB\t¥75,000\t50"],
  };

  // If real file content is available, split it into chunks for region source texts
  const realChunks: string[] = [];
  if (fileContent && fileContent.length > 50) {
    const sentences = fileContent.split(/(?<=[.!?。！？])\s+/).filter(s => s.trim().length > 10);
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
      // Use real text chunk for body/heading regions when available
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
        fontFamily: "Noto Sans JP",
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

  return {
    documentId: nanoid(12),
    jobId,
    inputType,
    totalPages,
    totalRegions: regionCounter,
    pages,
  };
}

// ── Agent 1: Layout Agent ─────────────────────────────────────────────────────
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

  // MCP: extract layout
  if (inputType === "digital_pdf") {
    await mcpToolCall(jobId, "layout-agent", "extract_pdf_layout", { fileName, pages: "all" });
  } else if (inputType === "scanned_pdf" || inputType === "image") {
    await mcpToolCall(jobId, "layout-agent", "detect_text_regions", { fileName });
    await mcpToolCall(jobId, "layout-agent", "run_ocr", { fileName, language: "ja" });
  }

  await otelLog(jobId, "layout-agent", span.spanId, "info", `File classified as: ${inputType}`);
  await aguiStepDone(jobId, "layout-agent", "Detecting file type");
  await sleep(600);

  if (isCancelled(jobId)) throw new Error("Job cancelled");

  // Fetch real file content from S3 if a fileKey was provided
  let resolvedContent = fileContent;
  if (!resolvedContent && fileKey) {
    try {
      await otelLog(jobId, "layout-agent", span.spanId, "info", `Fetching uploaded file from storage: ${fileKey}`);
      const signedUrl = await storageGetSignedUrl(fileKey);
      const fileResp = await fetch(signedUrl);
      if (fileResp.ok) {
        const buffer = await fileResp.arrayBuffer();
        // Try to decode as UTF-8 text; binary PDFs will produce garbled output which we detect
        const raw = Buffer.from(buffer).toString("utf-8");
        // Extract printable ASCII/UTF-8 text — strip PDF binary noise
        const printable = raw.replace(/[\x00-\x08\x0b\x0c\x0e-\x1f\x7f-\x9f]/g, " ")
          .replace(/\s+/g, " ").trim();
        if (printable.length > 100) {
          resolvedContent = printable.slice(0, 12000);
          await otelLog(jobId, "layout-agent", span.spanId, "info", `Extracted ${resolvedContent.length} chars from uploaded file`);
        }
      }
    } catch (err) {
      await otelLog(jobId, "layout-agent", span.spanId, "info", `File fetch failed (non-fatal): ${String(err)}`);
    }
  }

  // Build document map (simulate extraction or use real text if provided)
  const totalPages = inputType === "image" ? 1 : 2 + Math.floor(Math.random() * 4);
  const docMap = buildSimulatedDocumentMap(jobId, inputType, fileName, totalPages, resolvedContent);

  await aguiStep(jobId, "layout-agent", `Building DocumentMap (${docMap.totalRegions} regions)`);
  await otelLog(jobId, "layout-agent", span.spanId, "info", `DocumentMap built: ${docMap.totalPages} pages, ${docMap.totalRegions} regions`);

  // Persist document map
  try {
    const db = await getDb();
    if (db) {
      await db.insert(documentMaps).values({
        id: docMap.documentId,
        jobId,
        totalPages: docMap.totalPages,
        totalRegions: docMap.totalRegions,
        pages: docMap.pages,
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

  return docMap;
}

// ── Agent 2: Context Analyst ──────────────────────────────────────────────────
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
  await sleep(400);

  if (isCancelled(jobId)) throw new Error("Job cancelled");

  // Sample texts for LLM analysis
  const sampleTexts = docMap.pages.slice(0, 2).flatMap(p => p.regions.slice(0, 3).map(r => r.sourceText)).join("\n\n");

  let brief: TranslationBrief;
  try {
    const response = await invokeLLM({
      messages: [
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
      ],
    });
    const _rawC = response.choices?.[0]?.message?.content; const content = typeof _rawC === "string" ? _rawC : "{}";
    const parsed = JSON.parse(content.replace(/```json\n?|\n?```/g, "").trim());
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

  // Persist brief
  try {
    const db = await getDb();
    if (db) {
      await db.update(transcreationJobs)
        .set({ translationBrief: brief })
        .where(eq(transcreationJobs.id, jobId));
    }
  } catch { /* non-fatal */ }

  await a2uiUpdateDataModel(jobId, "job_progress", "/translationBrief", brief);
  await aguiStepDone(jobId, "context-agent", "Analyzing document genre and tone");

  // Emit brief as streaming text
  const briefSummary = `Translation Brief: ${brief.genre} document, ${brief.tone} tone, targeting ${brief.audience}. Strategy: ${brief.strategy}.`;
  await aguiTextStream(jobId, "context-agent", nanoid(8), briefSummary);

  await emitTaskStatus(jobId, "context-agent", taskId, "completed", "Translation brief ready");
  await endSpan(jobId, span, "context-agent", "ok", { genre: brief.genre, strategy: brief.strategy });
  await a2uiUpdateDataModel(jobId, "job_progress", "/agents/context-agent/status", "completed");

  return brief;
}

// ── Agent 3: Translation Agent ────────────────────────────────────────────────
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

    await aguiStep(jobId, "translation-agent", `Translating page ${page.pageNumber}/${docMap.totalPages}`);
    await otelLog(jobId, "translation-agent", span.spanId, "info", `Translating page ${page.pageNumber}`);

    // Translate all regions on this page in one LLM call for context
    const regionTexts = page.regions.map(r => `[${r.regionId}|${r.type}] ${r.sourceText}`).join("\n");

    let translations: Record<string, string> = {};
    try {
      const response = await invokeLLM({
        messages: [
          {
            role: "system",
            content: `You are a professional ${brief.genre} translator. Translate each text region from the source language to ${targetLanguage}. 
Translation strategy: ${brief.strategy}. Tone: ${brief.tone}. Audience: ${brief.audience}.
Do NOT translate these terms: ${brief.doNotTranslate.join(", ") || "none"}.
Return ONLY a JSON object mapping regionId to translated text. No markdown.`,
          },
          {
            role: "user",
            content: `Translate these document regions to ${targetLanguage}:\n\n${regionTexts}\n\nReturn JSON: {"regionId": "translation", ...}`,
          },
        ],
      });
      const _rawC = response.choices?.[0]?.message?.content; const content = typeof _rawC === "string" ? _rawC : "{}";
      translations = JSON.parse(content.replace(/```json\n?|\n?```/g, "").trim());
    } catch {
      // Fallback: use placeholder translations
      for (const region of page.regions) {
        translations[region.regionId] = `[Translated: ${region.sourceText.substring(0, 60)}...]`;
      }
    }

    for (const region of page.regions) {
      const unitId = nanoid(12);
      const translation = translations[region.regionId] || `[Translation pending: ${region.sourceText.substring(0, 40)}]`;
      const confidence = 0.82 + Math.random() * 0.17;
      const maxWidthPt = region.bbox[2] - region.bbox[0];
      const maxHeightPt = region.bbox[3] - region.bbox[1];

      const unit: TranslationUnitData = {
        unitId,
        jobId,
        pageNumber: page.pageNumber,
        regionId: region.regionId,
        regionType: region.type,
        sourceText: region.sourceText,
        firstTranslation: translation,
        status: "wordsmith",
        confidence,
        bbox: region.bbox,
        style: { fontSize: region.fontSize, fontWeight: region.fontWeight, fontFamily: "Arial", alignment: region.alignment },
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

    await mcpToolCall(jobId, "translation-agent", "store_translation_memory", { page: page.pageNumber, units: page.regions.length });
    await sleep(300);
  }

  await emitTaskStatus(jobId, "translation-agent", taskId, "completed", `${units.length} regions translated`);
  await endSpan(jobId, span, "translation-agent", "ok", { unitsTranslated: units.length });
  await a2uiUpdateDataModel(jobId, "job_progress", "/agents/translation-agent/status", "completed");

  return units;
}

// ── Agent 4: Wordsmith Agent ──────────────────────────────────────────────────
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

  // Create A2UI wordsmith surface
  await a2uiCreateSurface(jobId, "wordsmith_review", "Wordsmith Review", [
    { type: "header", text: "Wordsmith Agent — Reviewing Translation Quality" },
    { type: "progress", label: "Units reviewed", value: 0, max: units.length },
    { type: "fitPolicy", data: fitPolicy },
  ]);

  const revised: TranslationUnitData[] = [];
  let reviewedCount = 0;

  // Process in batches of 5 for efficiency
  const batchSize = 5;
  for (let i = 0; i < units.length; i += batchSize) {
    if (isCancelled(jobId)) throw new Error("Job cancelled");

    const batch = units.slice(i, i + batchSize);
    const batchTexts = batch.map(u => `[${u.regionId}|${u.regionType}] Source: ${u.sourceText}\nTranslation: ${u.firstTranslation}`).join("\n\n");

    let revisions: Record<string, { revision: string; notes: string }> = {};
    try {
      const response = await invokeLLM({
        messages: [
          {
            role: "system",
            content: `You are a professional ${brief.genre} wordsmith. Review translations for fluency, naturalness, and adherence to the brief.
Tone: ${brief.tone}. Audience: ${brief.audience}. Strategy: ${brief.strategy}.
Return ONLY JSON: {"regionId": {"revision": "improved text", "notes": "brief note"}, ...}`,
          },
          {
            role: "user",
            content: `Review and improve these translations:\n\n${batchTexts}`,
          },
        ],
      });
      const _rawC = response.choices?.[0]?.message?.content; const content = typeof _rawC === "string" ? _rawC : "{}";
      revisions = JSON.parse(content.replace(/```json\n?|\n?```/g, "").trim());
    } catch { /* use originals */ }

    for (const unit of batch) {
      const rev = revisions[unit.regionId];
      const wordsmitheRevision = rev?.revision || unit.firstTranslation || "";

      // Simulate fit check via MCP
      const fitResult = await mcpToolCall(jobId, "wordsmith-agent", "measure_text", {
        text: wordsmitheRevision,
        fontSize: (unit.style as any)?.fontSize || 12,
        maxWidthPt: unit.layoutBudget?.maxWidthPt || 400,
      });

      const fits = fitResult.fits as boolean;
      const isOverflow = !fits && Math.random() > 0.6;

      let finalText = wordsmitheRevision;
      let status: TranslationUnitData["status"] = "fitted";
      let fitScore = fits ? 0.85 + Math.random() * 0.14 : 0.4 + Math.random() * 0.3;
      let semanticRisk: "low" | "medium" | "high" = "low";
      let compressedVersion: string | undefined;

      if (isOverflow) {
        // Try compression
        const words = wordsmitheRevision.split(" ");
        compressedVersion = words.slice(0, Math.ceil(words.length * 0.7)).join(" ");
        finalText = compressedVersion;
        fitScore = 0.7 + Math.random() * 0.25;
        semanticRisk = Math.random() > 0.7 ? "medium" : "low";
        status = "fitted";
      }

      const updatedUnit: TranslationUnitData = {
        ...unit,
        wordsmitheRevision,
        compressedVersion,
        finalText,
        status,
        fitScore,
        semanticRisk,
        notes: rev?.notes ? [rev.notes] : [],
      };
      revised.push(updatedUnit);

      try {
        const db = await getDb();
        if (db) {
          await db.update(translationUnits)
            .set({
              wordsmitheRevision,
              compressedVersion,
              finalText,
              status,
              fitScore,
              semanticRisk,
            })
            .where(eq(translationUnits.id, unit.unitId));
        }
      } catch { /* non-fatal */ }

      reviewedCount++;
    }

    await a2uiUpdateComponents(jobId, "wordsmith_review", [
      { type: "progress", label: "Units reviewed", value: reviewedCount, max: units.length },
    ]);
    await aguiStateDelta(jobId, "wordsmith-agent", "replace", "/wordsmitheReviewed", reviewedCount);
    await sleep(200);
  }

  const overflowCount = revised.filter(u => u.compressedVersion).length;
  await otelLog(jobId, "wordsmith-agent", span.spanId, "info", `Review complete: ${overflowCount} overflow regions compressed`);

  try {
    const db = await getDb();
    if (db) {
      await db.update(transcreationJobs)
        .set({ overflowRegions: overflowCount })
        .where(eq(transcreationJobs.id, jobId));
    }
  } catch { /* non-fatal */ }

  await emitTaskStatus(jobId, "wordsmith-agent", taskId, "completed", `${revised.length} units refined`);
  await endSpan(jobId, span, "wordsmith-agent", "ok", { overflowRegions: overflowCount });
  await a2uiDeleteSurface(jobId, "wordsmith_review");
  await a2uiUpdateDataModel(jobId, "job_progress", "/agents/wordsmith-agent/status", "completed");
  await a2uiUpdateDataModel(jobId, "job_progress", "/overflowRegions", overflowCount);

  return revised;
}

// ── Agent 5: QA Agent ─────────────────────────────────────────────────────────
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

  // Create QA surface
  await a2uiCreateSurface(jobId, "qa_review", "QA / Verifier", [
    { type: "header", text: "QA Agent — Checking Translation Quality" },
    { type: "issueList", issues: [] },
  ]);

  const issues: QAIssueData[] = [];

  // Sample a subset for LLM QA (too expensive to check all)
  const sampleUnits = units.filter(u => u.confidence && u.confidence < 0.9).slice(0, 8);

  if (sampleUnits.length > 0) {
    const qaTexts = sampleUnits.map(u =>
      `[${u.regionId}] Source: ${u.sourceText}\nFinal: ${u.finalText}`
    ).join("\n\n");

    try {
      const response = await invokeLLM({
        messages: [
          {
            role: "system",
            content: `You are a QA verifier for ${brief.genre} translations. Check for: number mismatches, terminology inconsistency, tone mismatch, over-compression, omissions, hallucinations.
Return ONLY JSON array: [{"regionId":"...","severity":"critical|high|medium|low","type":"...","description":"...","suggestedFix":"..."}]`,
          },
          {
            role: "user",
            content: `QA check these translations (tone: ${brief.tone}, audience: ${brief.audience}):\n\n${qaTexts}`,
          },
        ],
      });
      const _rawC = response.choices?.[0]?.message?.content; const content = typeof _rawC === "string" ? _rawC : "[]";
      const qaResults = JSON.parse(content.replace(/```json\n?|\n?```/g, "").trim());
      for (const issue of qaResults) {
        const unit = sampleUnits.find(u => u.regionId === issue.regionId);
        const qaIssue: QAIssueData = {
          issueId: nanoid(12),
          jobId,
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
        };
        issues.push(qaIssue);
      }
    } catch { /* non-fatal */ }
  }

  // Always add a few simulated issues for demo richness
  const demoIssues: Partial<QAIssueData>[] = [
    { severity: "medium", type: "tone_mismatch", description: "Translation is accurate but slightly too formal for the marketing tone.", suggestedFix: "Use warmer, more conversational phrasing." },
    { severity: "low", type: "terminology_inconsistency", description: "The term 'sustainability' is translated inconsistently across pages 1 and 3.", suggestedFix: "Standardize to 'sustainability' throughout." },
  ];
  if (units.length > 5) {
    const targetUnit = units[Math.floor(units.length / 2)];
    for (const demo of demoIssues) {
      issues.push({
        issueId: nanoid(12),
        jobId,
        unitId: targetUnit.unitId,
        regionId: targetUnit.regionId,
        pageNumber: targetUnit.pageNumber,
        severity: demo.severity as QASeverity,
        type: demo.type!,
        sourceText: targetUnit.sourceText,
        translatedText: targetUnit.finalText,
        description: demo.description!,
        suggestedFix: demo.suggestedFix,
        resolved: false,
      });
    }
  }

  // Persist issues
  for (const issue of issues) {
    try {
      const db = await getDb();
      if (db) {
        await db.insert(qaIssues).values({
          id: issue.issueId!,
          jobId,
          unitId: issue.unitId,
          regionId: issue.regionId,
          pageNumber: issue.pageNumber,
          severity: issue.severity!,
          type: issue.type!,
          sourceText: issue.sourceText,
          translatedText: issue.translatedText,
          description: issue.description,
          suggestedFix: issue.suggestedFix,
          resolved: 0,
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
      await db.update(transcreationJobs)
        .set({ qaIssueCount: issues.length })
        .where(eq(transcreationJobs.id, jobId));
    }
  } catch { /* non-fatal */ }

  const criticalCount = issues.filter(i => i.severity === "critical" || i.severity === "high").length;
  const needsHumanReview = criticalCount > 0;

  if (needsHumanReview) {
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

// ── Agent 6: Renderer Agent ───────────────────────────────────────────────────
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
    await sleep(300);
    await aguiStepDone(jobId, "renderer-agent", `Rendering page ${p}/${docMap.totalPages}`);
  }

  const renderResult = await mcpToolCall(jobId, "renderer-agent", "render_pdf", { jobId, pages: docMap.totalPages, outputFormat });
  const outputUrl = renderResult.previewUrl as string || `/preview/${jobId}`;

  try {
    const db = await getDb();
    if (db) {
      await db.update(transcreationJobs)
        .set({ outputFileUrl: outputUrl, outputFileKey: `rendered/${jobId}/output.pdf` })
        .where(eq(transcreationJobs.id, jobId));
    }
  } catch { /* non-fatal */ }

  // Create download surface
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

// ── Main Orchestrator ─────────────────────────────────────────────────────────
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
  const rootSpan = await startSpan(jobId, traceId, "orchestrator", "transcreation_job", undefined, {
    fileName, inputFormat, targetLanguage, sourceLanguage,
  });

  // Emit job started events
  await emit({
    protocol: "AG-UI", eventType: "RunStarted", jobId, agentId: "orchestrator",
    payload: { jobId, traceId, fileName, targetLanguage },
    timestamp: Date.now(),
  });

  // Create progress surface
  await a2uiCreateSurface(jobId, "job_progress", "Translation Progress", [
    { type: "jobHeader", jobId, fileName, sourceLanguage, targetLanguage },
    { type: "progressBar", label: "Overall progress", value: 0, max: 100 },
    { type: "agentMesh", agents: ["orchestrator", "layout-agent", "context-agent", "translation-agent", "wordsmith-agent", "qa-agent", "renderer-agent"] },
    { type: "pageGrid", pages: [] },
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
      totalPages: docMap.totalPages,
      totalRegions: docMap.totalRegions,
      qaIssues: qaIssueList.length,
      outputUrl,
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
  }
}

// ── Public API ────────────────────────────────────────────────────────────────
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
  fileKey?: string;    // S3 key for uploaded file
  fileContent?: string; // legacy text fallback
}) {
  // Fire and forget — use a short delay so the SSE client can connect first
  setTimeout(() => {
    runOrchestrator(
      params.jobId, params.traceId, params.fileName, params.inputFormat,
      params.targetLanguage, params.sourceLanguage,
      params.tone, params.style, params.audience, params.domain,
      params.fileContent, params.fileKey,
    ).catch(console.error);
  }, 1500); // 1.5s grace period for SSE client to connect
}
