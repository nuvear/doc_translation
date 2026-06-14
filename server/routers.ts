import { z } from "zod";
import { COOKIE_NAME } from "@shared/const";
import { getSessionCookieOptions } from "./_core/cookies";
import { systemRouter } from "./_core/systemRouter";
import { publicProcedure, router } from "./_core/trpc";
import { startAgentPipeline, cancelRun, AGENT_CARDS, sseManager } from "./agentEngine";
import { getRecentRuns, getRunById, getTasksByRunId, getEventsByRunId, getSpansByRunId } from "./db";
import { nanoid } from "nanoid";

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

    // Start a new multi-agent pipeline run
    startRun: publicProcedure
      .input(z.object({ userGoal: z.string().min(1).max(500) }))
      .mutation(async ({ input }) => {
        const runId = await startAgentPipeline(input.userGoal);
        return { runId };
      }),

    // Cancel an in-flight run
    cancelRun: publicProcedure
      .input(z.object({ runId: z.string() }))
      .mutation(({ input }) => {
        cancelRun(input.runId);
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
});

export type AppRouter = typeof appRouter;
