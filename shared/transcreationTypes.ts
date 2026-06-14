// ── Transcreation Agent IDs ──────────────────────────────────────────────────
export type TranscreationAgentId =
  | "orchestrator"
  | "layout-agent"
  | "context-agent"
  | "translation-agent"
  | "wordsmith-agent"
  | "qa-agent"
  | "renderer-agent";

// ── Job Status ───────────────────────────────────────────────────────────────
export type JobStatus =
  | "UPLOADED" | "CLASSIFYING" | "EXTRACTING" | "ANALYZING"
  | "TRANSLATING" | "WORDSMITH" | "LAYOUT_FITTING" | "QA"
  | "RENDERING" | "COMPLETED" | "FAILED" | "CANCELLED" | "AWAITING_HUMAN";

// ── Input Classification ─────────────────────────────────────────────────────
export type InputType = "digital_pdf" | "scanned_pdf" | "image" | "mixed_pdf" | "unknown";

// ── Translation Unit Status ──────────────────────────────────────────────────
export type TUStatus =
  | "pending" | "translating" | "wordsmith" | "fitting"
  | "fitted" | "overflow" | "human_review" | "approved" | "failed";

// ── QA Issue Severity ────────────────────────────────────────────────────────
export type QASeverity = "critical" | "high" | "medium" | "low";

// ── Protocol Stream Event ────────────────────────────────────────────────────
export interface JobStreamEvent {
  protocol: "A2A" | "AG-UI" | "A2UI" | "OTel" | "MCP";
  eventType: string;
  jobId: string;
  agentId?: TranscreationAgentId;
  payload: Record<string, unknown>;
  timestamp: number;
}

// ── DocumentMap types ────────────────────────────────────────────────────────
export interface DocumentRegion {
  regionId: string;
  type: "title" | "heading" | "body" | "caption" | "footnote" | "table" | "header" | "footer" | "label" | "button";
  bbox: [number, number, number, number]; // [x, y, x2, y2] in points
  sourceText: string;
  fontSize: number;
  fontWeight: "normal" | "bold";
  fontFamily: string;
  color: string;
  alignment: "left" | "center" | "right";
  maxLines: number;
  readingOrder: number;
  ocrConfidence?: number;
  /** Raw text item IDs from pdfjs extraction — used by in-place renderer */
  rawItemIds?: string[];
}

export interface DocumentPage {
  pageNumber: number;
  width: number;
  height: number;
  units: "pt";
  regions: DocumentRegion[];
}

export interface DocumentMapData {
  documentId: string;
  jobId: string;
  inputType: InputType;
  totalPages: number;
  totalRegions: number;
  pages: DocumentPage[];
}

// ── Translation Brief ────────────────────────────────────────────────────────
export interface TranslationBrief {
  genre: string;
  tone: string;
  audience: string;
  strategy: "literal" | "natural_authorial" | "transcreation";
  doNotTranslate: string[];
  terminology: Array<{ source: string; target: string; note: string }>;
  styleNotes: string;
}

// ── Translation Unit ─────────────────────────────────────────────────────────
export interface TranslationUnitData {
  unitId: string;
  jobId: string;
  pageNumber: number;
  regionId: string;
  regionType: string;
  sourceText: string;
  firstTranslation?: string;
  wordsmitheRevision?: string;
  compressedVersion?: string;
  finalText?: string;
  status: TUStatus;
  confidence?: number;
  fitScore?: number;
  semanticRisk?: "low" | "medium" | "high";
  bbox?: [number, number, number, number];
  style?: Record<string, unknown>;
  layoutBudget?: { maxWidthPt: number; maxHeightPt: number; maxLines: number };
  notes?: string[];
}

// ── QA Issue ─────────────────────────────────────────────────────────────────
export interface QAIssueData {
  issueId: string;
  jobId: string;
  unitId?: string;
  regionId?: string;
  pageNumber?: number;
  severity: QASeverity;
  type: string;
  sourceText?: string;
  translatedText?: string;
  description: string;
  suggestedFix?: string;
  resolved: boolean;
}

// ── Fit Policy ───────────────────────────────────────────────────────────────
export interface FitPolicy {
  preserveMeaning: "mandatory";
  preserveTone: "mandatory";
  allowCompression: boolean;
  allowOmissionOfRedundancy: boolean;
  allowOmissionOfMeaning: boolean;
  maxSemanticDrift: number;
  minFontSizePt: number;
  allowCondensedFont: boolean;
  humanReviewIfCannotFit: boolean;
}

// ── MCP Tool Types ────────────────────────────────────────────────────────────
export type MCPToolName =
  | "extract_pdf_layout"
  | "run_ocr"
  | "detect_text_regions"
  | "measure_text"
  | "render_pdf"
  | "render_text_on_image"
  | "lookup_glossary"
  | "store_translation_memory"
  | "remove_source_text"
  | "export_image";

export interface MCPToolCall {
  toolName: MCPToolName;
  args: Record<string, unknown>;
  result?: Record<string, unknown>;
  durationMs?: number;
}

// ── Agent Metadata ────────────────────────────────────────────────────────────
export const TRANSCREATION_AGENT_META: Record<TranscreationAgentId, {
  name: string;
  icon: string;
  color: string;
  description: string;
  mcpTools: MCPToolName[];
}> = {
  "orchestrator": {
    name: "Orchestrator",
    icon: "⚙️",
    color: "#8b5cf6",
    description: "Job lifecycle, dynamic routing, AG-UI streaming, A2UI surface management",
    mcpTools: [],
  },
  "layout-agent": {
    name: "Layout Agent",
    icon: "📐",
    color: "#3b82f6",
    description: "PDF/image parsing, region extraction, DocumentMap artifact",
    mcpTools: ["extract_pdf_layout", "run_ocr", "detect_text_regions"],
  },
  "context-agent": {
    name: "Context Analyst",
    icon: "🔍",
    color: "#06b6d4",
    description: "Genre, tone, audience, translation brief, glossary",
    mcpTools: ["lookup_glossary"],
  },
  "translation-agent": {
    name: "Translation Agent",
    icon: "🌐",
    color: "#10b981",
    description: "Contextual section-level translation with layout budget",
    mcpTools: ["lookup_glossary", "store_translation_memory"],
  },
  "wordsmith-agent": {
    name: "Wordsmith Agent",
    icon: "✍️",
    color: "#f59e0b",
    description: "Fluency, naturalness, overflow compression with fit policy",
    mcpTools: ["measure_text"],
  },
  "qa-agent": {
    name: "QA / Verifier",
    icon: "🔬",
    color: "#ef4444",
    description: "Semantic equivalence, numbers, terminology, tone consistency",
    mcpTools: ["lookup_glossary"],
  },
  "renderer-agent": {
    name: "Renderer Agent",
    icon: "🖨️",
    color: "#ec4899",
    description: "Reconstructed PDF/image output, preview thumbnails",
    mcpTools: ["render_pdf", "render_text_on_image", "remove_source_text", "export_image"],
  },
};

// ── Self-Healing Types ──────────────────────────────────────────────────────
export type RecoveryAction =
  | "retry_with_backoff"
  | "retry_with_simplified_prompt"
  | "use_cached_checkpoint"
  | "skip_and_continue"
  | "escalate_to_human"
  | "abort_job";

export type FailureType =
  | "llm_timeout"
  | "llm_error"
  | "ocr_low_confidence"
  | "overflow_unresolvable"
  | "s3_error"
  | "parse_error"
  | "unknown";

export interface RecoveryEvent {
  jobId: string;
  agentId: TranscreationAgentId;
  step: string;
  failureType: FailureType;
  failureReason: string;
  recoveryAction: RecoveryAction;
  attempt: number;
  outcome: "success" | "failed" | "escalated";
  durationMs?: number;
}

export interface AgentHeartbeat {
  jobId: string;
  agentId: TranscreationAgentId;
  step: string;
  progressPct: number;
  message: string;
  timestampMs: number;
}

export interface CheckpointSaved {
  jobId: string;
  agentId: TranscreationAgentId;
  step: string;
  idempotencyKey: string;
  attempt: number;
}

// ── Job State (derived from events on frontend) ───────────────────────────────
export interface AgentJobState {
  jobId: string;
  status: JobStatus;
  inputType: InputType;
  sourceLanguage: string;
  targetLanguage: string;
  totalPages: number;
  currentPage: number;
  totalRegions: number;
  completedRegions: number;
  overflowRegions: number;
  qaIssueCount: number;
  translationBrief?: TranslationBrief;
  agentStatuses: Record<TranscreationAgentId, {
    status: "idle" | "working" | "completed" | "failed";
    currentStep?: string;
    lastSeenMs?: number;
    taskId?: string;
  }>;
  translationUnits: TranslationUnitData[];
  qaIssues: QAIssueData[];
  spans: Array<{
    spanId: string;
    parentSpanId?: string;
    agentId: string;
    operationName: string;
    status: "ok" | "error" | "unset";
    startTimeMs: number;
    endTimeMs?: number;
    durationMs?: number;
    attributes?: Record<string, unknown>;
  }>;
  surfaces: Record<string, {
    surfaceId: string;
    title: string;
    components: unknown[];
    dataModel: Record<string, unknown>;
  }>;
  humanInputPending: boolean;
  humanInputContext?: Record<string, unknown>;
  events: JobStreamEvent[];
  outputFileUrl?: string;
  // Self-healing state
  recoveryHistory: RecoveryEvent[];
  agentHeartbeats: Record<TranscreationAgentId, AgentHeartbeat>;
  stalledAgents: Set<TranscreationAgentId>;
}
