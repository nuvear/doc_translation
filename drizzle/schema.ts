import {
  int,
  mysqlEnum,
  mysqlTable,
  text,
  timestamp,
  varchar,
  json,
  bigint,
  float,
} from "drizzle-orm/mysql-core";

export const users = mysqlTable("users", {
  id: int("id").autoincrement().primaryKey(),
  openId: varchar("openId", { length: 64 }).notNull().unique(),
  name: text("name"),
  email: varchar("email", { length: 320 }),
  loginMethod: varchar("loginMethod", { length: 64 }),
  role: mysqlEnum("role", ["user", "admin"]).default("user").notNull(),
  createdAt: timestamp("createdAt").defaultNow().notNull(),
  updatedAt: timestamp("updatedAt").defaultNow().onUpdateNow().notNull(),
  lastSignedIn: timestamp("lastSignedIn").defaultNow().notNull(),
});

export type User = typeof users.$inferSelect;
export type InsertUser = typeof users.$inferInsert;

// ── A2A Agent Runs ──────────────────────────────────────────────────────────
export const agentRuns = mysqlTable("agent_runs", {
  id: varchar("id", { length: 64 }).primaryKey(),
  status: mysqlEnum("status", ["submitted", "working", "completed", "failed", "cancelled"]).notNull().default("submitted"),
  traceId: varchar("traceId", { length: 64 }).notNull(),
  startedAt: timestamp("startedAt").defaultNow().notNull(),
  completedAt: timestamp("completedAt"),
  totalTokens: int("totalTokens").default(0),
  errorMessage: text("errorMessage"),
  metadata: json("metadata"),
});

export type AgentRun = typeof agentRuns.$inferSelect;

// ── A2A Tasks (one per agent per run) ───────────────────────────────────────
export const agentTasks = mysqlTable("agent_tasks", {
  id: varchar("id", { length: 64 }).primaryKey(),
  runId: varchar("runId", { length: 64 }).notNull(),
  agentId: mysqlEnum("agentId", ["planner-agent", "research-agent", "writer-agent", "verifier-agent", "compliance-agent"]).notNull(),
  status: mysqlEnum("status", ["submitted", "working", "completed", "failed", "cancelled"]).notNull().default("submitted"),
  currentStep: text("currentStep"),
  startedAt: timestamp("startedAt").defaultNow().notNull(),
  completedAt: timestamp("completedAt"),
  latencyMs: int("latencyMs"),
  tokenCount: int("tokenCount").default(0),
  artifact: json("artifact"),
  a2aPayload: json("a2aPayload"),
});

export type AgentTask = typeof agentTasks.$inferSelect;

// ── AG-UI Events ─────────────────────────────────────────────────────────────
export const agentEvents = mysqlTable("agent_events", {
  id: int("id").autoincrement().primaryKey(),
  runId: varchar("runId", { length: 64 }).notNull(),
  taskId: varchar("taskId", { length: 64 }),
  agentId: varchar("agentId", { length: 64 }),
  protocol: mysqlEnum("protocol", ["A2A", "AG-UI", "A2UI", "OTel"]).notNull(),
  eventType: varchar("eventType", { length: 64 }).notNull(),
  payload: json("payload").notNull(),
  timestamp: bigint("timestamp", { mode: "number" }).notNull(),
});

export type AgentEvent = typeof agentEvents.$inferSelect;

// ── OTel Spans ───────────────────────────────────────────────────────────────
export const otelSpans = mysqlTable("otel_spans", {
  id: int("id").autoincrement().primaryKey(),
  runId: varchar("runId", { length: 64 }).notNull(),
  traceId: varchar("traceId", { length: 64 }).notNull(),
  spanId: varchar("spanId", { length: 64 }).notNull(),
  parentSpanId: varchar("parentSpanId", { length: 64 }),
  agentId: varchar("agentId", { length: 64 }).notNull(),
  operationName: varchar("operationName", { length: 128 }).notNull(),
  status: mysqlEnum("status", ["ok", "error", "unset"]).default("unset").notNull(),
  startTimeMs: bigint("startTimeMs", { mode: "number" }).notNull(),
  endTimeMs: bigint("endTimeMs", { mode: "number" }),
  durationMs: float("durationMs"),
  attributes: json("attributes"),
  logs: json("logs"),
});

export type OtelSpan = typeof otelSpans.$inferSelect;

// ── Transcreation Jobs ──────────────────────────────────────────────────────
export const transcreationJobs = mysqlTable("transcreation_jobs", {
  id: varchar("id", { length: 64 }).primaryKey(),
  userId: varchar("userId", { length: 64 }),
  status: mysqlEnum("status", [
    "UPLOADED", "CLASSIFYING", "EXTRACTING", "ANALYZING", "TRANSLATING",
    "WORDSMITH", "LAYOUT_FITTING", "QA", "RENDERING", "COMPLETED",
    "FAILED", "CANCELLED", "AWAITING_HUMAN"
  ]).notNull().default("UPLOADED"),
  sourceLanguage: varchar("sourceLanguage", { length: 16 }).notNull().default("auto"),
  targetLanguage: varchar("targetLanguage", { length: 16 }).notNull(),
  inputFormat: varchar("inputFormat", { length: 32 }).notNull(),
  outputFormat: varchar("outputFormat", { length: 32 }).notNull(),
  inputType: mysqlEnum("inputType", ["digital_pdf", "scanned_pdf", "image", "mixed_pdf", "unknown"]).default("unknown"),
  tone: varchar("tone", { length: 64 }),
  style: varchar("style", { length: 64 }),
  audience: varchar("audience", { length: 64 }),
  domain: varchar("domain", { length: 64 }),
  sourceFileKey: varchar("sourceFileKey", { length: 256 }),
  sourceFileUrl: text("sourceFileUrl"),
  outputFileKey: varchar("outputFileKey", { length: 256 }),
  outputFileUrl: text("outputFileUrl"),
  totalPages: int("totalPages").default(0),
  currentPage: int("currentPage").default(0),
  totalRegions: int("totalRegions").default(0),
  completedRegions: int("completedRegions").default(0),
  overflowRegions: int("overflowRegions").default(0),
  qaIssueCount: int("qaIssueCount").default(0),
  traceId: varchar("traceId", { length: 64 }).notNull(),
  translationBrief: json("translationBrief"),
  requiresHumanReview: int("requiresHumanReview").default(0),
  errorMessage: text("errorMessage"),
  createdAt: timestamp("createdAt").defaultNow().notNull(),
  completedAt: timestamp("completedAt"),
});

export type TranscreationJob = typeof transcreationJobs.$inferSelect;
export type InsertTranscreationJob = typeof transcreationJobs.$inferInsert;

// ── Document Maps ────────────────────────────────────────────────────────────
export const documentMaps = mysqlTable("document_maps", {
  id: varchar("id", { length: 64 }).primaryKey(),
  jobId: varchar("jobId", { length: 64 }).notNull(),
  totalPages: int("totalPages").notNull().default(0),
  totalRegions: int("totalRegions").notNull().default(0),
  pages: json("pages").notNull(),
  createdAt: timestamp("createdAt").defaultNow().notNull(),
});

export type DocumentMap = typeof documentMaps.$inferSelect;

// ── Translation Units ────────────────────────────────────────────────────────
export const translationUnits = mysqlTable("translation_units", {
  id: varchar("id", { length: 64 }).primaryKey(),
  jobId: varchar("jobId", { length: 64 }).notNull(),
  pageNumber: int("pageNumber").notNull(),
  regionId: varchar("regionId", { length: 64 }).notNull(),
  regionType: varchar("regionType", { length: 32 }).notNull().default("body"),
  sourceText: text("sourceText").notNull(),
  firstTranslation: text("firstTranslation"),
  wordsmitheRevision: text("wordsmitheRevision"),
  compressedVersion: text("compressedVersion"),
  finalText: text("finalText"),
  status: mysqlEnum("status", [
    "pending", "translating", "wordsmith", "fitting", "fitted",
    "overflow", "human_review", "approved", "failed"
  ]).notNull().default("pending"),
  confidence: float("confidence"),
  fitScore: float("fitScore"),
  semanticRisk: varchar("semanticRisk", { length: 16 }),
  bbox: json("bbox"),
  style: json("style"),
  layoutBudget: json("layoutBudget"),
  notes: json("notes"),
  humanEdited: int("humanEdited").default(0),
  createdAt: timestamp("createdAt").defaultNow().notNull(),
  updatedAt: timestamp("updatedAt").defaultNow().onUpdateNow().notNull(),
});

export type TranslationUnit = typeof translationUnits.$inferSelect;

// ── QA Issues ────────────────────────────────────────────────────────────────
export const qaIssues = mysqlTable("qa_issues", {
  id: varchar("id", { length: 64 }).primaryKey(),
  jobId: varchar("jobId", { length: 64 }).notNull(),
  unitId: varchar("unitId", { length: 64 }),
  regionId: varchar("regionId", { length: 64 }),
  pageNumber: int("pageNumber"),
  severity: mysqlEnum("severity", ["critical", "high", "medium", "low"]).notNull().default("medium"),
  type: varchar("type", { length: 64 }).notNull(),
  sourceText: text("sourceText"),
  translatedText: text("translatedText"),
  description: text("description"),
  suggestedFix: text("suggestedFix"),
  resolved: int("resolved").default(0),
  createdAt: timestamp("createdAt").defaultNow().notNull(),
});

export type QAIssue = typeof qaIssues.$inferSelect;

// ── Job Events (protocol stream log) ─────────────────────────────────────────
export const jobEvents = mysqlTable("job_events", {
  id: int("id").autoincrement().primaryKey(),
  jobId: varchar("jobId", { length: 64 }).notNull(),
  agentId: varchar("agentId", { length: 64 }),
  protocol: mysqlEnum("protocol", ["A2A", "AG-UI", "A2UI", "OTel", "MCP"]).notNull(),
  eventType: varchar("eventType", { length: 64 }).notNull(),
  payload: json("payload").notNull(),
  timestamp: bigint("timestamp", { mode: "number" }).notNull(),
});

export type JobEvent = typeof jobEvents.$inferSelect;

// ── Job OTel Spans ────────────────────────────────────────────────────────────
export const jobSpans = mysqlTable("job_spans", {
  id: int("id").autoincrement().primaryKey(),
  jobId: varchar("jobId", { length: 64 }).notNull(),
  traceId: varchar("traceId", { length: 64 }).notNull(),
  spanId: varchar("spanId", { length: 64 }).notNull(),
  parentSpanId: varchar("parentSpanId", { length: 64 }),
  agentId: varchar("agentId", { length: 64 }).notNull(),
  operationName: varchar("operationName", { length: 128 }).notNull(),
  status: mysqlEnum("status", ["ok", "error", "unset"]).default("unset").notNull(),
  startTimeMs: bigint("startTimeMs", { mode: "number" }).notNull(),
  endTimeMs: bigint("endTimeMs", { mode: "number" }),
  durationMs: float("durationMs"),
  attributes: json("attributes"),
  logs: json("logs"),
});

export type JobSpan = typeof jobSpans.$inferSelect;

// ── Job Checkpoints (self-healing durable state) ──────────────────────────────
export const jobCheckpoints = mysqlTable("job_checkpoints", {
  id: varchar("id", { length: 64 }).primaryKey(),
  jobId: varchar("jobId", { length: 64 }).notNull(),
  pageId: varchar("pageId", { length: 64 }),
  regionId: varchar("regionId", { length: 64 }),
  step: varchar("step", { length: 64 }).notNull(),
  status: mysqlEnum("status", ["completed", "failed", "skipped"]).notNull().default("completed"),
  idempotencyKey: varchar("idempotencyKey", { length: 256 }).notNull(),
  inputHash: varchar("inputHash", { length: 64 }),
  outputArtifact: json("outputArtifact"),
  traceId: varchar("traceId", { length: 64 }),
  attempt: int("attempt").default(1).notNull(),
  createdAt: timestamp("createdAt").defaultNow().notNull(),
});

export type JobCheckpoint = typeof jobCheckpoints.$inferSelect;
export type InsertJobCheckpoint = typeof jobCheckpoints.$inferInsert;

// ── Recovery History ──────────────────────────────────────────────────────────
export const recoveryHistory = mysqlTable("recovery_history", {
  id: int("id").autoincrement().primaryKey(),
  jobId: varchar("jobId", { length: 64 }).notNull(),
  pageId: varchar("pageId", { length: 64 }),
  regionId: varchar("regionId", { length: 64 }),
  step: varchar("step", { length: 64 }).notNull(),
  failureType: varchar("failureType", { length: 64 }).notNull(),
  failureReason: text("failureReason"),
  recoveryAction: varchar("recoveryAction", { length: 64 }).notNull(),
  attempt: int("attempt").notNull().default(1),
  outcome: mysqlEnum("outcome", ["success", "failed", "escalated"]).notNull(),
  durationMs: float("durationMs"),
  traceId: varchar("traceId", { length: 64 }),
  createdAt: timestamp("createdAt").defaultNow().notNull(),
});

export type RecoveryHistoryEntry = typeof recoveryHistory.$inferSelect;
export type InsertRecoveryHistoryEntry = typeof recoveryHistory.$inferInsert;
