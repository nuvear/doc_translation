import { eq, desc, and } from "drizzle-orm";
import { drizzle } from "drizzle-orm/mysql2";
import {
  transcreationJobs, documentMaps, translationUnits,
  qaIssues, jobEvents, jobSpans, jobCheckpoints, recoveryHistory,
  type InsertTranscreationJob, type InsertJobCheckpoint, type InsertRecoveryHistoryEntry,
} from "../drizzle/schema";

let _db: ReturnType<typeof drizzle> | null = null;

export async function getDb() {
  if (!_db && process.env.DATABASE_URL) {
    try {
      _db = drizzle(process.env.DATABASE_URL);
    } catch (error) {
      console.warn("[TranscreationDB] Failed to connect:", error);
      _db = null;
    }
  }
  return _db;
}

// ── Jobs ─────────────────────────────────────────────────────────────────────
export async function createJob(job: InsertTranscreationJob) {
  const db = await getDb();
  if (!db) return;
  await db.insert(transcreationJobs).values(job);
}

export async function getJob(jobId: string) {
  const db = await getDb();
  if (!db) return null;
  const rows = await db.select().from(transcreationJobs).where(eq(transcreationJobs.id, jobId)).limit(1);
  return rows[0] ?? null;
}

export async function listRecentJobs(limit = 20) {
  const db = await getDb();
  if (!db) return [];
  return db.select().from(transcreationJobs).orderBy(desc(transcreationJobs.createdAt)).limit(limit);
}

// ── Translation Units ─────────────────────────────────────────────────────────
export async function getTranslationUnits(jobId: string) {
  const db = await getDb();
  if (!db) return [];
  return db.select().from(translationUnits).where(eq(translationUnits.jobId, jobId));
}

export async function updateTranslationUnit(unitId: string, finalText: string) {
  const db = await getDb();
  if (!db) return;
  await db.update(translationUnits)
    .set({ finalText, status: "approved", humanEdited: 1 })
    .where(eq(translationUnits.id, unitId));
}

// ── QA Issues ─────────────────────────────────────────────────────────────────
export async function getQAIssues(jobId: string) {
  const db = await getDb();
  if (!db) return [];
  return db.select().from(qaIssues).where(eq(qaIssues.jobId, jobId));
}

export async function resolveQAIssue(issueId: string) {
  const db = await getDb();
  if (!db) return;
  await db.update(qaIssues).set({ resolved: 1 }).where(eq(qaIssues.id, issueId));
}

// ── Job Events ────────────────────────────────────────────────────────────────
export async function getJobEvents(jobId: string, limit = 200) {
  const db = await getDb();
  if (!db) return [];
  return db.select().from(jobEvents)
    .where(eq(jobEvents.jobId, jobId))
    .orderBy(jobEvents.timestamp)
    .limit(limit);
}

// ── Job Spans ─────────────────────────────────────────────────────────────────
export async function getJobSpans(jobId: string) {
  const db = await getDb();
  if (!db) return [];
  return db.select().from(jobSpans).where(eq(jobSpans.jobId, jobId));
}

// ── Checkpoints ──────────────────────────────────────────────────────────────
export async function saveCheckpoint(checkpoint: InsertJobCheckpoint) {
  const db = await getDb();
  if (!db) return;
  await db.insert(jobCheckpoints)
    .values(checkpoint)
    .onDuplicateKeyUpdate({ set: { status: checkpoint.status ?? "completed", outputArtifact: checkpoint.outputArtifact } });
}

export async function getCheckpoints(jobId: string) {
  const db = await getDb();
  if (!db) return [];
  return db.select().from(jobCheckpoints)
    .where(eq(jobCheckpoints.jobId, jobId))
    .orderBy(jobCheckpoints.createdAt);
}

export async function getCheckpoint(jobId: string, stepId: string) {
  const db = await getDb();
  if (!db) return null;
  const rows = await db.select().from(jobCheckpoints)
    .where(and(eq(jobCheckpoints.jobId, jobId), eq(jobCheckpoints.step, stepId)))
    .limit(1);
  return rows[0] ?? null;
}

// ── Recovery History ──────────────────────────────────────────────────────────
export async function recordRecovery(entry: InsertRecoveryHistoryEntry) {
  const db = await getDb();
  if (!db) return;
  await db.insert(recoveryHistory).values(entry);
}

export async function getRecoveryHistory(jobId: string) {
  const db = await getDb();
  if (!db) return [];
  return db.select().from(recoveryHistory)
    .where(eq(recoveryHistory.jobId, jobId))
    .orderBy(recoveryHistory.createdAt);
}

export async function updateJobStatus(
  jobId: string,
  status: string,
  extras: Record<string, unknown> = {}
) {
  const db = await getDb();
  if (!db) return;
  await db.update(transcreationJobs)
    .set({ status: status as any, ...extras } as any)
    .where(eq(transcreationJobs.id, jobId));
}

// ── Document Map ──────────────────────────────────────────────────────────────
export async function getDocumentMap(jobId: string) {
  const db = await getDb();
  if (!db) return null;
  const rows = await db.select().from(documentMaps).where(eq(documentMaps.jobId, jobId)).limit(1);
  return rows[0] ?? null;
}
