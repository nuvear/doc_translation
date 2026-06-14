// Shared types for agent protocol demo — Dynamic Workflow Edition

export type AgentId =
  | "planner-agent"
  | "research-agent"
  | "writer-agent"
  | "verifier-agent"
  | "compliance-agent";

export type TaskStatus = "submitted" | "working" | "completed" | "failed" | "cancelled";
export type Protocol = "A2A" | "AG-UI" | "A2UI" | "OTel";

export type BranchPath =
  | "simple_answer"
  | "needs_research"
  | "low_confidence"
  | "needs_approval"
  | "risky_output";

export const BRANCH_META: Record<BranchPath, { label: string; description: string; color: string; colorClass: string }> = {
  simple_answer:   { label: "Simple Answer",   description: "Planner answers directly — no downstream agents needed",                  color: "#10b981", colorClass: "emerald" },
  needs_research:  { label: "Needs Research",  description: "Standard pipeline: Research → Writer",                                    color: "#06b6d4", colorClass: "cyan"    },
  low_confidence:  { label: "Low Confidence",  description: "Research confidence is low — Verifier loop before Writer",                color: "#f59e0b", colorClass: "amber"   },
  needs_approval:  { label: "Needs Approval",  description: "Human gate required before Writer proceeds",                              color: "#8b5cf6", colorClass: "violet"  },
  risky_output:    { label: "Risky Output",    description: "Writer output scanned by Compliance — retry loop if flagged",             color: "#ef4444", colorClass: "red"     },
};

export interface StreamEvent {
  protocol: Protocol;
  eventType: string;
  runId: string;
  taskId?: string;
  agentId?: string;
  payload: Record<string, unknown>;
  timestamp: number;
}

export interface AgentState {
  id: AgentId;
  name: string;
  status: TaskStatus | "idle";
  currentStep: string | null;
  lastSeenMs: number;
  taskId: string | null;
  tokenCount: number;
  latencyMs: number | null;
  loopCount?: number;
}

export interface WorkflowNode {
  id: AgentId | "human-gate";
  label: string;
  status: "pending" | "active" | "completed" | "skipped" | "failed" | "waiting";
  loopCount?: number;
}

export interface WorkflowEdge {
  from: string;
  to: string;
  label?: string;
  active?: boolean;
  conditional?: boolean;
}

export interface WorkflowGraph {
  nodes: WorkflowNode[];
  edges: WorkflowEdge[];
  activePath: BranchPath;
}

export interface A2UIComponent {
  id: string;
  type: string;
  props: Record<string, unknown>;
}

export interface A2UISurface {
  surfaceId: string;
  agentId: string;
  components: A2UIComponent[];
  dataModel: Record<string, unknown>;
}

export const PROTOCOL_COLORS: Record<Protocol, string> = {
  "A2A":   "#8b5cf6",
  "AG-UI": "#06b6d4",
  "A2UI":  "#f59e0b",
  "OTel":  "#10b981",
};

export const PROTOCOL_BG: Record<Protocol, string> = {
  "A2A":   "bg-violet-500/15 border-violet-500/30 text-violet-300",
  "AG-UI": "bg-cyan-500/15 border-cyan-500/30 text-cyan-300",
  "A2UI":  "bg-amber-500/15 border-amber-500/30 text-amber-300",
  "OTel":  "bg-emerald-500/15 border-emerald-500/30 text-emerald-300",
};

export const AGENT_META: Record<AgentId, { name: string; icon: string; color: string; colorClass: string }> = {
  "planner-agent":    { name: "Planner",    icon: "🧭", color: "#8b5cf6", colorClass: "violet"  },
  "research-agent":   { name: "Research",   icon: "🔬", color: "#06b6d4", colorClass: "cyan"    },
  "writer-agent":     { name: "Writer",     icon: "✍️",  color: "#f59e0b", colorClass: "amber"   },
  "verifier-agent":   { name: "Verifier",   icon: "✅", color: "#10b981", colorClass: "emerald" },
  "compliance-agent": { name: "Compliance", icon: "🛡️",  color: "#ef4444", colorClass: "red"     },
};
