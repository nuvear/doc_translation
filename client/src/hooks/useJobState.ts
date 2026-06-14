import { useState, useCallback } from "react";
import type {
  JobStreamEvent,
  TranscreationAgentId,
  JobStatus,
  QASeverity,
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
                [agentId]: { ...next.agents[agentId], status: "working", startedAt: Date.now() },
              };
              next.currentAgentId = agentId;
            }
          } else if (event.eventType === "TaskCompleted") {
            const agentId = event.payload?.agentId as TranscreationAgentId;
            if (agentId && next.agents[agentId]) {
              const startedAt = next.agents[agentId].startedAt ?? Date.now();
              next.agents = {
                ...next.agents,
                [agentId]: {
                  ...next.agents[agentId],
                  status: "completed",
                  progress: 100,
                  latencyMs: Date.now() - startedAt,
                },
              };
            }
          } else if (event.eventType === "TaskFailed") {
            const agentId = event.payload?.agentId as TranscreationAgentId;
            if (agentId && next.agents[agentId]) {
              next.agents = {
                ...next.agents,
                [agentId]: { ...next.agents[agentId], status: "failed" },
              };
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
          break;
      }

      return next;
    });
  }, []);

  return { state, handleEvent, reset };
}
