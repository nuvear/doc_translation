import { useReducer, useCallback } from "react";
import type {
  StreamEvent, AgentState, AgentId, A2UISurface, A2UIComponent,
  BranchPath, WorkflowGraph, WorkflowNode,
} from "../../../shared/agentTypes";

export interface RunState {
  runId: string | null;
  status: "idle" | "submitted" | "working" | "completed" | "failed" | "cancelled";
  userGoal: string;
  startedAt: number | null;
  completedAt: number | null;
  totalTokens: number;
  activeProtocol: string | null;
  branch: BranchPath | null;
  branchConfidence: number | null;
  branchReasoning: string | null;
  awaitingHumanInput: boolean;
  loopIterations: Record<string, number>;
}

export interface AgentDemoState {
  run: RunState;
  agents: Record<AgentId, AgentState>;
  surfaces: Record<string, A2UISurface>;
  activeProtocol: string | null;
  pipelineStage: "idle" | "planner" | "research" | "verifier" | "writer" | "compliance" | "human-gate" | "done";
  workflowGraph: WorkflowGraph | null;
}

const INITIAL_AGENTS: Record<AgentId, AgentState> = {
  "planner-agent":    { id: "planner-agent",    name: "Planner",    status: "idle", currentStep: null, lastSeenMs: 0, taskId: null, tokenCount: 0, latencyMs: null, loopCount: 0 },
  "research-agent":   { id: "research-agent",   name: "Research",   status: "idle", currentStep: null, lastSeenMs: 0, taskId: null, tokenCount: 0, latencyMs: null, loopCount: 0 },
  "writer-agent":     { id: "writer-agent",     name: "Writer",     status: "idle", currentStep: null, lastSeenMs: 0, taskId: null, tokenCount: 0, latencyMs: null, loopCount: 0 },
  "verifier-agent":   { id: "verifier-agent",   name: "Verifier",   status: "idle", currentStep: null, lastSeenMs: 0, taskId: null, tokenCount: 0, latencyMs: null, loopCount: 0 },
  "compliance-agent": { id: "compliance-agent", name: "Compliance", status: "idle", currentStep: null, lastSeenMs: 0, taskId: null, tokenCount: 0, latencyMs: null, loopCount: 0 },
};

const INITIAL_RUN: RunState = {
  runId: null, status: "idle", userGoal: "", startedAt: null, completedAt: null,
  totalTokens: 0, activeProtocol: null, branch: null, branchConfidence: null,
  branchReasoning: null, awaitingHumanInput: false, loopIterations: {},
};

const INITIAL_STATE: AgentDemoState = {
  run: INITIAL_RUN,
  agents: INITIAL_AGENTS,
  surfaces: {},
  activeProtocol: null,
  pipelineStage: "idle",
  workflowGraph: null,
};

type Action = { type: "EVENT"; event: StreamEvent } | { type: "RESET" };

function pipelineStageFromAgent(agentId: string): AgentDemoState["pipelineStage"] {
  const map: Record<string, AgentDemoState["pipelineStage"]> = {
    "planner-agent": "planner",
    "research-agent": "research",
    "writer-agent": "writer",
    "verifier-agent": "verifier",
    "compliance-agent": "compliance",
  };
  return map[agentId] ?? "idle";
}

function updateGraphNodeStatus(
  graph: WorkflowGraph,
  nodeId: string,
  status: WorkflowNode["status"],
  loopCount?: number,
): WorkflowGraph {
  return {
    ...graph,
    nodes: graph.nodes.map(n =>
      n.id === nodeId ? { ...n, status, ...(loopCount !== undefined ? { loopCount } : {}) } : n
    ),
  };
}

function reducer(state: AgentDemoState, action: Action): AgentDemoState {
  if (action.type === "RESET") {
    return { ...INITIAL_STATE, agents: { ...INITIAL_AGENTS }, run: { ...INITIAL_RUN } };
  }

  const { event } = action;
  const now = event.timestamp;
  const agentId = event.agentId as AgentId | undefined;
  const nextState = { ...state, activeProtocol: event.protocol };

  // ── A2A Events ──────────────────────────────────────────────────────────────
  if (event.protocol === "A2A") {
    if (event.eventType === "RunCreated") {
      return {
        ...nextState,
        run: { ...INITIAL_RUN, runId: event.runId, status: "submitted", userGoal: (event.payload.userGoal as string) ?? "", startedAt: now },
        agents: { ...INITIAL_AGENTS },
        surfaces: {},
        pipelineStage: "idle",
        workflowGraph: null,
      };
    }

    if (event.eventType === "BranchDecision") {
      const branch = event.payload.branch as BranchPath;
      const confidence = event.payload.confidence as number;
      const reasoning = event.payload.reasoning as string;
      return {
        ...nextState,
        run: { ...nextState.run, branch, branchConfidence: confidence, branchReasoning: reasoning },
      };
    }

    if (event.eventType === "WorkflowMutation") {
      const graph = event.payload.graph as WorkflowGraph;
      return { ...nextState, workflowGraph: graph };
    }

    if (event.eventType === "HumanInputRequired") {
      const updatedGraph = nextState.workflowGraph
        ? updateGraphNodeStatus(nextState.workflowGraph, "human-gate", "waiting")
        : null;
      return {
        ...nextState,
        run: { ...nextState.run, awaitingHumanInput: true },
        pipelineStage: "human-gate",
        workflowGraph: updatedGraph,
      };
    }

    if (event.eventType === "HumanInputReceived") {
      const approved = event.payload.approved as boolean;
      const updatedGraph = nextState.workflowGraph
        ? updateGraphNodeStatus(nextState.workflowGraph, "human-gate", approved ? "completed" : "failed")
        : null;
      return {
        ...nextState,
        run: { ...nextState.run, awaitingHumanInput: false },
        workflowGraph: updatedGraph,
      };
    }

    if (event.eventType === "LoopIteration") {
      const loopingTo = event.payload.loopingTo as string;
      const iteration = event.payload.iteration as number;
      const loopIterations = { ...nextState.run.loopIterations, [loopingTo]: (nextState.run.loopIterations[loopingTo] ?? 0) + 1 };
      // Reset the target agent's status for the loop
      const targetId = loopingTo as AgentId;
      const updatedAgents = {
        ...nextState.agents,
        [targetId]: { ...nextState.agents[targetId], status: "submitted" as const, currentStep: `Loop iteration ${iteration + 1}`, loopCount: (nextState.agents[targetId]?.loopCount ?? 0) + 1 },
      };
      const updatedGraph = nextState.workflowGraph
        ? updateGraphNodeStatus(nextState.workflowGraph, loopingTo, "active", (nextState.agents[targetId]?.loopCount ?? 0) + 1)
        : null;
      return { ...nextState, run: { ...nextState.run, loopIterations }, agents: updatedAgents, workflowGraph: updatedGraph };
    }

    if (event.eventType === "TaskCreated" && agentId) {
      const updatedGraph = nextState.workflowGraph
        ? updateGraphNodeStatus(nextState.workflowGraph, agentId, "active")
        : null;
      return {
        ...nextState,
        run: { ...nextState.run, status: "working" },
        agents: {
          ...nextState.agents,
          [agentId]: { ...nextState.agents[agentId], status: "submitted", taskId: event.payload.taskId as string, lastSeenMs: now },
        },
        pipelineStage: pipelineStageFromAgent(agentId),
        workflowGraph: updatedGraph,
      };
    }

    if (event.eventType === "TaskStatusUpdate" && agentId) {
      const status = event.payload.status as AgentState["status"];
      const currentStep = (event.payload.currentStep as string) ?? null;
      const tokenCount = (event.payload.tokenCount as number) ?? nextState.agents[agentId]?.tokenCount ?? 0;
      const latencyMs = (event.payload.latencyMs as number) ?? nextState.agents[agentId]?.latencyMs ?? null;
      const updatedGraph = nextState.workflowGraph && (status === "completed" || status === "failed")
        ? updateGraphNodeStatus(nextState.workflowGraph, agentId, status === "completed" ? "completed" : "failed")
        : nextState.workflowGraph;
      return {
        ...nextState,
        agents: {
          ...nextState.agents,
          [agentId]: { ...nextState.agents[agentId], status, currentStep, lastSeenMs: now, tokenCount, latencyMs },
        },
        workflowGraph: updatedGraph,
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
      return { ...nextState, run: { ...nextState.run, status: "cancelled", completedAt: now, awaitingHumanInput: false }, pipelineStage: "done" };
    }
    if (event.eventType === "RunFailed") {
      return { ...nextState, run: { ...nextState.run, status: "failed", completedAt: now }, pipelineStage: "done" };
    }
  }

  // ── AG-UI Events ────────────────────────────────────────────────────────────
  if (event.protocol === "AG-UI" && agentId) {
    if (["RunStarted", "StepStarted", "TextMessageStart", "ToolCallStart"].includes(event.eventType)) {
      return {
        ...nextState,
        agents: { ...nextState.agents, [agentId]: { ...nextState.agents[agentId], lastSeenMs: now, status: "working" } },
      };
    }
    if (event.eventType === "RunFinished") {
      return { ...nextState, agents: { ...nextState.agents, [agentId]: { ...nextState.agents[agentId], lastSeenMs: now } } };
    }
    if (event.eventType === "RunError") {
      return { ...nextState, run: { ...nextState.run, status: "failed" } };
    }
  }

  // ── A2UI Events ─────────────────────────────────────────────────────────────
  if (event.protocol === "A2UI") {
    const payload = event.payload as Record<string, unknown>;

    if (event.eventType === "createSurface") {
      const cs = payload.createSurface as { surfaceId: string };
      return {
        ...nextState,
        surfaces: { ...nextState.surfaces, [cs.surfaceId]: { surfaceId: cs.surfaceId, agentId: agentId ?? "", components: [], dataModel: {} } },
      };
    }
    if (event.eventType === "updateComponents") {
      const uc = payload.updateComponents as { surfaceId: string; components: A2UIComponent[] };
      const existing = nextState.surfaces[uc.surfaceId];
      if (!existing) return nextState;
      const compMap = new Map(existing.components.map(c => [c.id, c]));
      for (const c of uc.components) compMap.set(c.id, c);
      return { ...nextState, surfaces: { ...nextState.surfaces, [uc.surfaceId]: { ...existing, components: Array.from(compMap.values()) } } };
    }
    if (event.eventType === "updateDataModel") {
      const ud = payload.updateDataModel as { surfaceId: string; path: string; value: unknown };
      const existing = nextState.surfaces[ud.surfaceId];
      if (!existing) return nextState;
      const newDm = ud.path === "/" ? (ud.value as Record<string, unknown>) : { ...existing.dataModel, [ud.path.replace("/", "")]: ud.value };
      return { ...nextState, surfaces: { ...nextState.surfaces, [ud.surfaceId]: { ...existing, dataModel: newDm } } };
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
  const processEvent = useCallback((event: StreamEvent) => { dispatch({ type: "EVENT", event }); }, []);
  const reset = useCallback(() => dispatch({ type: "RESET" }), []);
  return { state, processEvent, reset };
}
