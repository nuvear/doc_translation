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
