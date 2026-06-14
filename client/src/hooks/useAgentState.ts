import { useReducer, useCallback } from "react";
import type { StreamEvent, AgentState, AgentId, A2UISurface, A2UIComponent } from "../../../shared/agentTypes";

export interface RunState {
  runId: string | null;
  status: "idle" | "submitted" | "working" | "completed" | "failed" | "cancelled";
  userGoal: string;
  startedAt: number | null;
  completedAt: number | null;
  totalTokens: number;
  activeProtocol: string | null;
}

export interface AgentDemoState {
  run: RunState;
  agents: Record<AgentId, AgentState>;
  surfaces: Record<string, A2UISurface>;
  activeProtocol: string | null;
  pipelineStage: "idle" | "planner" | "research" | "writer" | "done";
}

const INITIAL_AGENTS: Record<AgentId, AgentState> = {
  "planner-agent": { id: "planner-agent", name: "Planner", status: "idle", currentStep: null, lastSeenMs: 0, taskId: null, tokenCount: 0, latencyMs: null },
  "research-agent": { id: "research-agent", name: "Research", status: "idle", currentStep: null, lastSeenMs: 0, taskId: null, tokenCount: 0, latencyMs: null },
  "writer-agent": { id: "writer-agent", name: "Writer", status: "idle", currentStep: null, lastSeenMs: 0, taskId: null, tokenCount: 0, latencyMs: null },
};

const INITIAL_STATE: AgentDemoState = {
  run: { runId: null, status: "idle", userGoal: "", startedAt: null, completedAt: null, totalTokens: 0, activeProtocol: null },
  agents: INITIAL_AGENTS,
  surfaces: {},
  activeProtocol: null,
  pipelineStage: "idle",
};

type Action = { type: "EVENT"; event: StreamEvent } | { type: "RESET" };

function pipelineStageFromAgent(agentId: string): AgentDemoState["pipelineStage"] {
  if (agentId === "planner-agent") return "planner";
  if (agentId === "research-agent") return "research";
  if (agentId === "writer-agent") return "writer";
  return "idle";
}

function reducer(state: AgentDemoState, action: Action): AgentDemoState {
  if (action.type === "RESET") return { ...INITIAL_STATE, agents: { ...INITIAL_AGENTS } };

  const { event } = action;
  const now = event.timestamp;
  const agentId = event.agentId as AgentId | undefined;

  // Track active protocol
  const nextState = { ...state, activeProtocol: event.protocol };

  // ── A2A Events ──────────────────────────────────────────────────────────
  if (event.protocol === "A2A") {
    if (event.eventType === "RunCreated") {
      return {
        ...nextState,
        run: { ...state.run, runId: event.runId, status: "submitted", userGoal: (event.payload.userGoal as string) ?? "", startedAt: now, completedAt: null, totalTokens: 0 },
        agents: { ...INITIAL_AGENTS },
        surfaces: {},
        pipelineStage: "idle",
      };
    }
    if (event.eventType === "TaskCreated" && agentId) {
      return {
        ...nextState,
        run: { ...nextState.run, status: "working" },
        agents: {
          ...nextState.agents,
          [agentId]: { ...nextState.agents[agentId], status: "submitted", taskId: event.payload.taskId as string, lastSeenMs: now },
        },
        pipelineStage: pipelineStageFromAgent(agentId),
      };
    }
    if (event.eventType === "TaskStatusUpdate" && agentId) {
      const status = event.payload.status as AgentState["status"];
      const currentStep = (event.payload.currentStep as string) ?? null;
      const tokenCount = (event.payload.tokenCount as number) ?? nextState.agents[agentId]?.tokenCount ?? 0;
      const latencyMs = (event.payload.latencyMs as number) ?? nextState.agents[agentId]?.latencyMs ?? null;
      return {
        ...nextState,
        agents: {
          ...nextState.agents,
          [agentId]: { ...nextState.agents[agentId], status, currentStep, lastSeenMs: now, tokenCount, latencyMs },
        },
      };
    }
    if (event.eventType === "RunCompleted") {
      return {
        ...nextState,
        run: { ...nextState.run, status: "completed", completedAt: now, totalTokens: (event.payload.totalTokens as number) ?? 0 },
        pipelineStage: "done",
      };
    }
    if (event.eventType === "RunCancelled") {
      return {
        ...nextState,
        run: { ...nextState.run, status: "cancelled", completedAt: now },
        pipelineStage: "done",
      };
    }
    if (event.eventType === "RunFailed") {
      return {
        ...nextState,
        run: { ...nextState.run, status: "failed", completedAt: now },
        pipelineStage: "done",
      };
    }
  }

  // ── AG-UI Events ────────────────────────────────────────────────────────
  if (event.protocol === "AG-UI" && agentId) {
    if (event.eventType === "RunStarted" || event.eventType === "StepStarted" || event.eventType === "TextMessageStart" || event.eventType === "ToolCallStart") {
      return {
        ...nextState,
        agents: { ...nextState.agents, [agentId]: { ...nextState.agents[agentId], lastSeenMs: now, status: "working" } },
      };
    }
    if (event.eventType === "RunFinished") {
      return {
        ...nextState,
        agents: { ...nextState.agents, [agentId]: { ...nextState.agents[agentId], lastSeenMs: now } },
      };
    }
    if (event.eventType === "RunError") {
      return {
        ...nextState,
        run: { ...nextState.run, status: "failed" },
      };
    }
  }

  // ── A2UI Events ─────────────────────────────────────────────────────────
  if (event.protocol === "A2UI") {
    const payload = event.payload as Record<string, unknown>;

    if (event.eventType === "createSurface") {
      const cs = payload.createSurface as { surfaceId: string };
      return {
        ...nextState,
        surfaces: {
          ...nextState.surfaces,
          [cs.surfaceId]: { surfaceId: cs.surfaceId, agentId: agentId ?? "", components: [], dataModel: {} },
        },
      };
    }

    if (event.eventType === "updateComponents") {
      const uc = payload.updateComponents as { surfaceId: string; components: A2UIComponent[] };
      const existing = nextState.surfaces[uc.surfaceId];
      if (!existing) return nextState;
      // Merge components by id
      const compMap = new Map(existing.components.map(c => [c.id, c]));
      for (const c of uc.components) compMap.set(c.id, c);
      return {
        ...nextState,
        surfaces: {
          ...nextState.surfaces,
          [uc.surfaceId]: { ...existing, components: Array.from(compMap.values()) },
        },
      };
    }

    if (event.eventType === "updateDataModel") {
      const ud = payload.updateDataModel as { surfaceId: string; path: string; value: unknown };
      const existing = nextState.surfaces[ud.surfaceId];
      if (!existing) return nextState;
      const newDm = ud.path === "/" ? (ud.value as Record<string, unknown>) : { ...existing.dataModel, [ud.path.replace("/", "")]: ud.value };
      return {
        ...nextState,
        surfaces: {
          ...nextState.surfaces,
          [ud.surfaceId]: { ...existing, dataModel: newDm },
        },
      };
    }

    if (event.eventType === "deleteSurface") {
      const ds = payload.deleteSurface as { surfaceId: string };
      const newSurfaces = { ...nextState.surfaces };
      delete newSurfaces[ds.surfaceId];
      return { ...nextState, surfaces: newSurfaces };
    }
  }

  return nextState;
}

export function useAgentState() {
  const [state, dispatch] = useReducer(reducer, INITIAL_STATE);

  const processEvent = useCallback((event: StreamEvent) => {
    dispatch({ type: "EVENT", event });
  }, []);

  const reset = useCallback(() => dispatch({ type: "RESET" }), []);

  return { state, processEvent, reset };
}
