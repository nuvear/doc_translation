// Shared types for agent protocol demo

export type AgentId = "planner-agent" | "research-agent" | "writer-agent";
export type TaskStatus = "submitted" | "working" | "completed" | "failed" | "cancelled";
export type Protocol = "A2A" | "AG-UI" | "A2UI" | "OTel";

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
  "A2A": "#8b5cf6",   // violet
  "AG-UI": "#06b6d4", // cyan
  "A2UI": "#f59e0b",  // amber
  "OTel": "#10b981",  // emerald
};

export const PROTOCOL_BG: Record<Protocol, string> = {
  "A2A": "bg-violet-500/15 border-violet-500/30 text-violet-300",
  "AG-UI": "bg-cyan-500/15 border-cyan-500/30 text-cyan-300",
  "A2UI": "bg-amber-500/15 border-amber-500/30 text-amber-300",
  "OTel": "bg-emerald-500/15 border-emerald-500/30 text-emerald-300",
};

export const AGENT_META: Record<AgentId, { name: string; icon: string; color: string; colorClass: string }> = {
  "planner-agent": { name: "Planner", icon: "🧭", color: "#8b5cf6", colorClass: "violet" },
  "research-agent": { name: "Research", icon: "🔬", color: "#06b6d4", colorClass: "cyan" },
  "writer-agent": { name: "Writer", icon: "✍️", color: "#f59e0b", colorClass: "amber" },
};
