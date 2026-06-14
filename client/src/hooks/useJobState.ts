import { useState, useCallback } from "react";
import type {
  JobStreamEvent,
  TranscreationAgentId,
  JobStatus,
  QASeverity,
  RecoveryEvent,
  AgentHeartbeat,
} from "../../../shared/transcreationTypes";

export interface AgentState {
  id: TranscreationAgentId;
  status: "idle" | "working" | "completed" | "failed" | "skipped";
  currentStep: string;
  progress: number; // 0–100
  tokenCount: number;
  latencyMs: number;
  startedAt: number | null;
}

export interface A2UISurface {
  surfaceId: string;
  agentId: TranscreationAgentId;
  title: string;
  components: Record<string, unknown>[];
  dataModel: Record<string, unknown>;
  createdAt: number;
}

export interface QAIssueLive {
  issueId: string;
  unitId: string;
  severity: QASeverity;
  category: string;
  description: string;
  suggestion: string;
  resolved: boolean;
}

export interface OtelSpanLive {
  spanId: string;
  parentSpanId: string | null;
  agentId: TranscreationAgentId;
  operationName: string;
  startTime: number;
  endTime: number | null;
  status: "ok" | "error" | "unset";
  attributes: Record<string, unknown>;
}

export interface JobStateSnapshot {
  jobId: string | null;
  status: JobStatus | "idle";
  branch: string | null;
  currentAgentId: TranscreationAgentId | null;
  agents: Record<TranscreationAgentId, AgentState>;
  events: JobStreamEvent[];
  surfaces: A2UISurface[];
  qaIssues: QAIssueLive[];
  spans: OtelSpanLive[];
  metrics: {
    totalTokens: number;
    totalLatencyMs: number;
    pageCount: number;
    regionCount: number;
    overflowCount: number;
    retryCount: number;
    ocrConfidence: number | null;
    translationConfidence: number | null;
  };
  activeProtocol: "A2A" | "AG-UI" | "A2UI" | "OTel" | "MCP" | null;
  humanGatePending: boolean;
  outputArtifact: string | null;
  errorMessage: string | null;
  // Self-healing state
  recoveryHistory: RecoveryEvent[];
  agentHeartbeats: Partial<Record<TranscreationAgentId, AgentHeartbeat>>;
  stalledAgents: Set<TranscreationAgentId>;
  recoveryBanners: Partial<Record<TranscreationAgentId, { action: string; attempt: number; reason: string }>>;
}

const AGENT_IDS: TranscreationAgentId[] = [
  "orchestrator",
  "layout-agent",
  "context-agent",
  "translation-agent",
  "wordsmith-agent",
  "qa-agent",
  "renderer-agent",
];

function makeInitialAgents(): Record<TranscreationAgentId, AgentState> {
  return Object.fromEntries(
    AGENT_IDS.map((id) => [
      id,
      {
        id,
        status: "idle",
        currentStep: "",
        progress: 0,
        tokenCount: 0,
        latencyMs: 0,
        startedAt: null,
      } satisfies AgentState,
    ])
  ) as Record<TranscreationAgentId, AgentState>;
}

function makeInitialState(jobId: string | null): JobStateSnapshot {
  return {
    jobId,
    status: "idle",
    branch: null,
    currentAgentId: null,
    agents: makeInitialAgents(),
    events: [],
    surfaces: [],
    qaIssues: [],
    spans: [],
    metrics: {
      totalTokens: 0,
      totalLatencyMs: 0,
      pageCount: 0,
      regionCount: 0,
      overflowCount: 0,
      retryCount: 0,
      ocrConfidence: null,
      translationConfidence: null,
    },
    activeProtocol: null,
    humanGatePending: false,
    outputArtifact: null,
    errorMessage: null,
    recoveryHistory: [],
    agentHeartbeats: {},
    stalledAgents: new Set<TranscreationAgentId>(),
    recoveryBanners: {},
  };
}

export function useJobState(jobId: string | null) {
  const [state, setState] = useState<JobStateSnapshot>(() => makeInitialState(jobId));

  const reset = useCallback((newJobId: string) => {
    setState(makeInitialState(newJobId));
  }, []);

  const handleEvent = useCallback((event: JobStreamEvent) => {
    setState((prev) => {
      const next = { ...prev, events: [...prev.events, event] };

      switch (event.protocol) {
        case "A2A":
          next.activeProtocol = "A2A";
          if (event.eventType === "RunCreated") {
            next.status = "EXTRACTING";
          } else if (event.eventType === "TaskCreated") {
            const agentId = event.payload?.agentId as TranscreationAgentId;
            if (agentId && next.agents[agentId]) {
              next.agents = {
                ...next.agents,
                [agentId]: { ...next.agents[agentId], status: "working", startedAt: event.timestamp ?? Date.now() },
              };
              next.currentAgentId = agentId;
            }
          } else if (event.eventType === "TaskStatusUpdate") {
            // Primary event the engine emits for agent progress
            const agentId = event.payload?.agentId as TranscreationAgentId;
            const taskStatus = event.payload?.status as string;
            const currentStep = event.payload?.currentStep as string ?? "";
            if (agentId && next.agents[agentId]) {
              if (taskStatus === "working") {
                next.agents = {
                  ...next.agents,
                  [agentId]: {
                    ...next.agents[agentId],
                    status: "working",
                    currentStep,
                    startedAt: next.agents[agentId].startedAt ?? (event.timestamp ?? Date.now()),
                  },
                };
                next.currentAgentId = agentId;
              } else if (taskStatus === "completed") {
                const startedAt = next.agents[agentId].startedAt ?? (event.timestamp ?? Date.now());
                next.agents = {
                  ...next.agents,
                  [agentId]: {
                    ...next.agents[agentId],
                    status: "completed",
                    progress: 100,
                    currentStep,
                    latencyMs: (event.timestamp ?? Date.now()) - startedAt,
                  },
                };
              } else if (taskStatus === "failed") {
                next.agents = {
                  ...next.agents,
                  [agentId]: { ...next.agents[agentId], status: "failed", currentStep },
                };
                next.errorMessage = (event.payload?.error as string) ?? "Agent failed";
              }
            }
          } else if (event.eventType === "JobStatusUpdate") {
            // Primary event the engine emits for job-level status transitions
            const jobStatus = event.payload?.status as JobStatus;
            if (jobStatus) {
              next.status = jobStatus;
              if (jobStatus === "COMPLETED") {
                next.outputArtifact = (event.payload?.outputKey as string) ?? null;
              } else if (jobStatus === "FAILED") {
                next.errorMessage = (event.payload?.error as string) ?? "Job failed";
              }
            }
          } else if (event.eventType === "TaskCompleted") {
            // Legacy / compatibility
            const agentId = event.payload?.agentId as TranscreationAgentId;
            if (agentId && next.agents[agentId]) {
              const startedAt = next.agents[agentId].startedAt ?? Date.now();
              next.agents = {
                ...next.agents,
                [agentId]: { ...next.agents[agentId], status: "completed", progress: 100, latencyMs: Date.now() - startedAt },
              };
            }
          } else if (event.eventType === "TaskFailed") {
            const agentId = event.payload?.agentId as TranscreationAgentId;
            if (agentId && next.agents[agentId]) {
              next.agents = { ...next.agents, [agentId]: { ...next.agents[agentId], status: "failed" } };
              next.errorMessage = (event.payload?.error as string) ?? "Agent failed";
            }
          } else if (event.eventType === "RunCompleted") {
            next.status = "COMPLETED";
            next.outputArtifact = event.payload?.outputKey as string ?? null;
          } else if (event.eventType === "RunFailed") {
            next.status = "FAILED";
            next.errorMessage = event.payload?.error as string ?? "Run failed";
          } else if (event.eventType === "RunCancelled") {
            next.status = "CANCELLED";
          } else if (event.eventType === "BranchDecision") {
            next.branch = event.payload?.branch as string ?? null;
          }
          break;

        case "AG-UI":
          next.activeProtocol = "AG-UI";
          if (event.eventType === "StepStarted") {
            const agentId = event.payload?.agentId as TranscreationAgentId;
            if (agentId && next.agents[agentId]) {
              next.agents = {
                ...next.agents,
                [agentId]: {
                  ...next.agents[agentId],
                  currentStep: event.payload?.stepName as string ?? "",
                  progress: Math.min(99, (next.agents[agentId].progress || 0) + 15),
                },
              };
            }
          } else if (event.eventType === "ToolCallEnd") {
            // Update metrics from tool results
            const result = event.payload?.result as Record<string, unknown> | undefined;
            if (result?.pageCount) next.metrics = { ...next.metrics, pageCount: result.pageCount as number };
            if (result?.regionCount) next.metrics = { ...next.metrics, regionCount: result.regionCount as number };
            if (result?.ocrConfidence) next.metrics = { ...next.metrics, ocrConfidence: result.ocrConfidence as number };
          } else if (event.eventType === "TextMessageEnd") {
            const agentId = event.payload?.agentId as TranscreationAgentId;
            const tokens = event.payload?.tokenCount as number ?? 0;
            if (agentId && next.agents[agentId]) {
              next.agents = {
                ...next.agents,
                [agentId]: {
                  ...next.agents[agentId],
                  tokenCount: (next.agents[agentId].tokenCount || 0) + tokens,
                },
              };
              next.metrics = { ...next.metrics, totalTokens: next.metrics.totalTokens + tokens };
            }
          } else if (event.eventType === "HumanInputRequired") {
            next.humanGatePending = true;
          } else if (event.eventType === "HumanInputReceived") {
            next.humanGatePending = false;
          } else if (event.eventType === "AgentHeartbeat") {
            const agentId = event.payload?.agentId as TranscreationAgentId;
            if (agentId) {
              const hb: AgentHeartbeat = {
                jobId: event.jobId,
                agentId,
                step: event.payload?.step as string ?? "",
                progressPct: event.payload?.progressPct as number ?? 0,
                message: event.payload?.message as string ?? "",
                timestampMs: (event.payload?.ts as number) ?? (event.payload?.timestampMs as number) ?? Date.now(),
              };
              next.agentHeartbeats = { ...next.agentHeartbeats, [agentId]: hb };
              // Clear stalled status when heartbeat received
              const newStalled = new Set(next.stalledAgents);
              newStalled.delete(agentId);
              next.stalledAgents = newStalled;
            }
          } else if (event.eventType === "RecoveryStarted") {
            const agentId = event.payload?.agentId as TranscreationAgentId;
            if (agentId) {
              next.recoveryBanners = {
                ...next.recoveryBanners,
                [agentId]: {
                  action: (event.payload?.recoveryAction as string) ?? "retry_with_backoff",
                  attempt: event.payload?.attempt as number ?? 1,
                  reason: (event.payload?.reason as string) ?? (event.payload?.failureReason as string) ?? "Unknown failure",
                },
              };
              next.metrics = { ...next.metrics, retryCount: next.metrics.retryCount + 1 };
            }
          } else if (event.eventType === "RecoverySucceeded" || event.eventType === "RecoveryCompleted") {
            const agentId = event.payload?.agentId as TranscreationAgentId;
            if (agentId) {
              const entry: RecoveryEvent = {
                jobId: event.jobId,
                agentId,
                step: event.payload?.step as string ?? "",
                failureType: (event.payload?.failureType as any) ?? "llm_timeout",
                failureReason: (event.payload?.failureReason as string) ?? "",
                recoveryAction: (event.payload?.recoveryAction as any) ?? "retry_with_backoff",
                attempt: event.payload?.attempt as number ?? 1,
                outcome: "success",
                durationMs: event.payload?.durationMs as number,
              };
              next.recoveryHistory = [...next.recoveryHistory, entry];
              // Clear banner on success
              const banners = { ...next.recoveryBanners };
              delete banners[agentId];
              next.recoveryBanners = banners;
            }
          } else if (event.eventType === "RecoveryEscalated") {
            const agentId = event.payload?.agentId as TranscreationAgentId;
            if (agentId) {
              const entry: RecoveryEvent = {
                jobId: event.jobId,
                agentId,
                step: event.payload?.step as string ?? "",
                failureType: "llm_timeout",
                failureReason: (event.payload?.reason as string) ?? "",
                recoveryAction: "retry_with_backoff",
                attempt: (event.payload?.maxRetries as number) ?? 3,
                outcome: "escalated",
              };
              next.recoveryHistory = [...next.recoveryHistory, entry];
              // Clear banner
              const banners = { ...next.recoveryBanners };
              delete banners[agentId];
              next.recoveryBanners = banners;
            }
          } else if (event.eventType === "AgentStalled") {
            const agentId = event.payload?.agentId as TranscreationAgentId;
            if (agentId) {
              const newStalled = new Set(next.stalledAgents);
              newStalled.add(agentId);
              next.stalledAgents = newStalled;
            }
          } else if (event.eventType === "AgentRecovered") {
            const agentId = event.payload?.agentId as TranscreationAgentId;
            if (agentId) {
              const newStalled = new Set(next.stalledAgents);
              newStalled.delete(agentId);
              next.stalledAgents = newStalled;
            }
          } else if (event.eventType === "RunFinished") {
            // AG-UI terminal event — marks job as COMPLETED if not already set by JobStatusUpdate
            if (next.status !== "COMPLETED" && next.status !== "FAILED" && next.status !== "CANCELLED") {
              next.status = "COMPLETED";
            }
          } else if (event.eventType === "RunError") {
            next.status = "FAILED";
            next.errorMessage = (event.payload?.message as string) ?? "Pipeline error";
          } else if (event.eventType === "StateDelta") {
            // StateDelta carries incremental job-level metrics
            const delta = event.payload as Record<string, unknown>;
            if (delta?.pageCount) next.metrics = { ...next.metrics, pageCount: delta.pageCount as number };
            if (delta?.regionCount) next.metrics = { ...next.metrics, regionCount: delta.regionCount as number };
            if (delta?.totalTokens) next.metrics = { ...next.metrics, totalTokens: delta.totalTokens as number };
            if (delta?.totalLatencyMs) next.metrics = { ...next.metrics, totalLatencyMs: delta.totalLatencyMs as number };
          } else if (event.eventType === "CheckpointSaved") {
            // No state change needed, just logged in events
          }
          break;

        case "A2UI":
          next.activeProtocol = "A2UI";
          if (event.eventType === "createSurface") {
            const surface: A2UISurface = {
              surfaceId: event.payload?.surfaceId as string,
              agentId: event.payload?.agentId as TranscreationAgentId,
              title: event.payload?.title as string ?? "Surface",
              components: (event.payload?.components as Record<string, unknown>[]) ?? [],
              dataModel: (event.payload?.dataModel as Record<string, unknown>) ?? {},
              createdAt: Date.now(),
            };
            next.surfaces = [...next.surfaces, surface];
          } else if (event.eventType === "updateComponents") {
            const surfaceId = event.payload?.surfaceId as string;
            next.surfaces = next.surfaces.map((s) =>
              s.surfaceId === surfaceId
                ? { ...s, components: (event.payload?.components as Record<string, unknown>[]) ?? s.components }
                : s
            );
          } else if (event.eventType === "updateDataModel") {
            const surfaceId = event.payload?.surfaceId as string;
            next.surfaces = next.surfaces.map((s) =>
              s.surfaceId === surfaceId
                ? { ...s, dataModel: { ...s.dataModel, ...(event.payload?.data as Record<string, unknown> ?? {}) } }
                : s
            );
          } else if (event.eventType === "deleteSurface") {
            const surfaceId = event.payload?.surfaceId as string;
            next.surfaces = next.surfaces.filter((s) => s.surfaceId !== surfaceId);
          } else if (event.eventType === "qaIssue") {
            const issue: QAIssueLive = {
              issueId: event.payload?.issueId as string,
              unitId: event.payload?.unitId as string,
              severity: event.payload?.severity as QASeverity,
              category: event.payload?.category as string,
              description: event.payload?.description as string,
              suggestion: event.payload?.suggestion as string,
              resolved: false,
            };
            next.qaIssues = [...next.qaIssues, issue];
          }
          break;

        case "OTel":
          next.activeProtocol = "OTel";
          if (event.eventType === "SpanStart") {
            const span: OtelSpanLive = {
              spanId: event.payload?.spanId as string,
              parentSpanId: event.payload?.parentSpanId as string | null ?? null,
              agentId: event.payload?.agentId as TranscreationAgentId,
              operationName: event.payload?.operationName as string,
              startTime: event.payload?.startTime as number ?? Date.now(),
              endTime: null,
              status: "unset",
              attributes: (event.payload?.attributes as Record<string, unknown>) ?? {},
            };
            next.spans = [...next.spans, span];
          } else if (event.eventType === "SpanEnd") {
            const spanId = event.payload?.spanId as string;
            next.spans = next.spans.map((s) =>
              s.spanId === spanId
                ? {
                    ...s,
                    endTime: event.payload?.endTime as number ?? Date.now(),
                    status: (event.payload?.status as "ok" | "error" | "unset") ?? "ok",
                    attributes: { ...s.attributes, ...(event.payload?.attributes as Record<string, unknown> ?? {}) },
                  }
                : s
            );
          }
          break;

        case "MCP":
          next.activeProtocol = "MCP";
          // MCP events are tool-call events; recovery events are emitted via AG-UI
          break;
      }

      return next;
    });
  }, []);

  return { state, handleEvent, reset };
}
