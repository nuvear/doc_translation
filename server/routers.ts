import { z } from "zod";
import { COOKIE_NAME } from "@shared/const";
import { getSessionCookieOptions } from "./_core/cookies";
import { systemRouter } from "./_core/systemRouter";
import { publicProcedure, router } from "./_core/trpc";
import { startAgentPipeline, cancelRun, resolveHumanInput, AGENT_CARDS, sseManager } from "./agentEngine";
import { startTranscreationJob, cancelJob, resolveHumanInput as resolveJobHumanInput, transcreationSSEManager } from "./transcreationEngine";
import {
  createJob, getJob, listRecentJobs,
  getTranslationUnits, updateTranslationUnit,
  getQAIssues, resolveQAIssue,
  getJobEvents, getJobSpans, getDocumentMap,
} from "./transcreationDb";
import { nanoid } from "nanoid";
import { getRecentRuns, getRunById, getTasksByRunId, getEventsByRunId, getSpansByRunId } from "./db";

const branchPathSchema = z.enum(["simple_answer", "needs_research", "low_confidence", "needs_approval", "risky_output"]);

export const appRouter = router({
  system: systemRouter,
  auth: router({
    me: publicProcedure.query(opts => opts.ctx.user),
    logout: publicProcedure.mutation(({ ctx }) => {
      const cookieOptions = getSessionCookieOptions(ctx.req);
      ctx.res.clearCookie(COOKIE_NAME, { ...cookieOptions, maxAge: -1 });
      return { success: true } as const;
    }),
  }),

  agent: router({
    // A2A: Agent card discovery
    getAgentCards: publicProcedure.query(() => {
      return Object.values(AGENT_CARDS);
    }),

    // Start a new multi-agent pipeline run with optional forced branch
    startRun: publicProcedure
      .input(z.object({
        userGoal: z.string().min(1).max(500),
        forceBranch: branchPathSchema.optional(),
      }))
      .mutation(async ({ input }) => {
        const runId = await startAgentPipeline(input.userGoal, input.forceBranch);
        return { runId };
      }),

    // Cancel an in-flight run
    cancelRun: publicProcedure
      .input(z.object({ runId: z.string() }))
      .mutation(({ input }) => {
        cancelRun(input.runId);
        return { success: true };
      }),

    // Resolve human-in-the-loop gate (approve or reject)
    resolveHumanInput: publicProcedure
      .input(z.object({
        runId: z.string(),
        approved: z.boolean(),
        note: z.string().optional(),
      }))
      .mutation(({ input }) => {
        resolveHumanInput(input.runId, input.approved, input.note);
        return { success: true };
      }),

    // Get recent runs list
    getRecentRuns: publicProcedure
      .input(z.object({ limit: z.number().min(1).max(50).default(10) }))
      .query(async ({ input }) => {
        return getRecentRuns(input.limit);
      }),

    // Get a single run with all tasks, events, spans
    getRunDetail: publicProcedure
      .input(z.object({ runId: z.string() }))
      .query(async ({ input }) => {
        const [run, tasks, events, spans] = await Promise.all([
          getRunById(input.runId),
          getTasksByRunId(input.runId),
          getEventsByRunId(input.runId),
          getSpansByRunId(input.runId),
        ]);
        return { run, tasks, events, spans };
      }),

    // Get SSE client count
    getSseClientCount: publicProcedure.query(() => {
      return { count: sseManager.getClientCount() };
    }),
  }),

  // ── Transcreation Router ────────────────────────────────────────────────────
  transcreation: router({
    // Start a new transcreation job
    startJob: publicProcedure
      .input(z.object({
        fileName: z.string().min(1).max(256),
        inputFormat: z.string().default("application/pdf"),
        targetLanguage: z.string().min(2).max(16),
        sourceLanguage: z.string().min(2).max(16).default("auto"),
        tone: z.string().optional(),
        style: z.string().optional(),
        audience: z.string().optional(),
        domain: z.string().optional(),
        fileKey: z.string().optional(),    // S3 key from /api/upload
        fileContent: z.string().optional(), // legacy / text-only fallback
      }))
      .mutation(async ({ input }) => {
        const jobId = nanoid(16);
        const traceId = nanoid(24);
        await createJob({
          id: jobId,
          traceId,
          targetLanguage: input.targetLanguage,
          sourceLanguage: input.sourceLanguage,
          inputFormat: input.inputFormat,
          outputFormat: input.inputFormat,
          tone: input.tone,
          style: input.style,
          audience: input.audience,
          domain: input.domain,
          sourceFileKey: input.fileKey || input.fileName,
          status: "UPLOADED",
        });
        await startTranscreationJob({
          jobId, traceId,
          fileName: input.fileName,
          inputFormat: input.inputFormat,
          targetLanguage: input.targetLanguage,
          sourceLanguage: input.sourceLanguage,
          tone: input.tone,
          style: input.style,
          audience: input.audience,
          domain: input.domain,
          fileKey: input.fileKey,
          fileContent: input.fileContent,
        });
        return { jobId, traceId };
      }),

    // Cancel a job
    cancelJob: publicProcedure
      .input(z.object({ jobId: z.string() }))
      .mutation(({ input }) => {
        cancelJob(input.jobId);
        return { success: true };
      }),

    // Resolve human-in-the-loop gate
    resolveHumanInput: publicProcedure
      .input(z.object({
        jobId: z.string(),
        approved: z.boolean(),
        note: z.string().optional(),
      }))
      .mutation(({ input }) => {
        resolveJobHumanInput(input.jobId, input.approved, input.note);
        return { success: true };
      }),

    // Get job detail
    getJob: publicProcedure
      .input(z.object({ jobId: z.string() }))
      .query(async ({ input }) => getJob(input.jobId)),

    // List recent jobs
    listJobs: publicProcedure
      .input(z.object({ limit: z.number().min(1).max(50).default(20) }))
      .query(async ({ input }) => listRecentJobs(input.limit)),

    // Get translation units for review
    getTranslationUnits: publicProcedure
      .input(z.object({ jobId: z.string() }))
      .query(async ({ input }) => getTranslationUnits(input.jobId)),

    // Update a translation unit (human edit)
    updateTranslationUnit: publicProcedure
      .input(z.object({ unitId: z.string(), finalText: z.string() }))
      .mutation(async ({ input }) => {
        await updateTranslationUnit(input.unitId, input.finalText);
        return { success: true };
      }),

    // Get QA issues
    getQAIssues: publicProcedure
      .input(z.object({ jobId: z.string() }))
      .query(async ({ input }) => getQAIssues(input.jobId)),

    // Resolve a QA issue
    resolveQAIssue: publicProcedure
      .input(z.object({ issueId: z.string() }))
      .mutation(async ({ input }) => {
        await resolveQAIssue(input.issueId);
        return { success: true };
      }),

    // Get job events (protocol stream log)
    getJobEvents: publicProcedure
      .input(z.object({ jobId: z.string(), limit: z.number().default(200) }))
      .query(async ({ input }) => getJobEvents(input.jobId, input.limit)),

    // Get OTel spans
    getJobSpans: publicProcedure
      .input(z.object({ jobId: z.string() }))
      .query(async ({ input }) => getJobSpans(input.jobId)),

    // Get document map
    getDocumentMap: publicProcedure
      .input(z.object({ jobId: z.string() }))
      .query(async ({ input }) => getDocumentMap(input.jobId)),

    // SSE client count
    getSseClientCount: publicProcedure.query(() => ({
      count: transcreationSSEManager.getClientCount(),
    })),

    // Get a signed download URL for the completed job's output file
    getDownloadUrl: publicProcedure
      .input(z.object({ jobId: z.string() }))
      .query(async ({ input }) => {
        const job = await getJob(input.jobId);
        if (!job) throw new Error("Job not found");
        if (job.status !== "COMPLETED") throw new Error("Job is not completed yet");
        if (!job.outputFileKey) throw new Error("No output file available for this job");
        const { storageGetSignedUrl } = await import("./storage");
        const url = await storageGetSignedUrl(job.outputFileKey);
        // storageGetSignedUrl returns an absolute CloudFront URL
        // The frontend should use it directly, not prepend the origin
        return {
          url,
          isAbsolute: url.startsWith("http"),
          filename: `transcreation_${input.jobId}_${job.targetLanguage}.${job.outputFormat.toLowerCase()}`,
          outputFormat: job.outputFormat,
        };
      }),
  }),
});

export type AppRouter = typeof appRouter;

