import { useMemo } from "react";
import type { AgentState, AgentId } from "../../../shared/agentTypes";
import type { RunState, AgentDemoState } from "@/hooks/useAgentState";

const AGENT_ORDER: AgentId[] = ["planner-agent", "research-agent", "writer-agent"];

const AGENT_CONFIG = {
  "planner-agent": { label: "Planner", shortLabel: "P", color: "violet", hex: "#8b5cf6", icon: "🧭" },
  "research-agent": { label: "Research", shortLabel: "R", color: "cyan", hex: "#06b6d4", icon: "🔬" },
  "writer-agent": { label: "Writer", shortLabel: "W", color: "amber", hex: "#f59e0b", icon: "✍️" },
} as const;

const STATUS_CONFIG = {
  idle: { label: "idle", dot: "bg-zinc-500", text: "text-zinc-400", glow: "" },
  submitted: { label: "submitted", dot: "bg-blue-400 animate-status-pulse", text: "text-blue-400", glow: "shadow-blue-500/20" },
  working: { label: "working", dot: "bg-emerald-400 animate-heartbeat", text: "text-emerald-400", glow: "shadow-emerald-500/30" },
  completed: { label: "completed", dot: "bg-violet-400", text: "text-violet-400", glow: "shadow-violet-500/20" },
  failed: { label: "failed", dot: "bg-red-400", text: "text-red-400", glow: "shadow-red-500/20" },
  cancelled: { label: "cancelled", dot: "bg-zinc-400", text: "text-zinc-400", glow: "" },
} as const;

interface AgentCardProps {
  agent: AgentState;
  isActive: boolean;
}

function AgentCard({ agent, isActive }: AgentCardProps) {
  const cfg = AGENT_CONFIG[agent.id as AgentId];
  const statusCfg = STATUS_CONFIG[agent.status as keyof typeof STATUS_CONFIG] ?? STATUS_CONFIG.idle;
  const lastSeenSec = agent.lastSeenMs > 0 ? Math.round((Date.now() - agent.lastSeenMs) / 1000) : null;

  return (
    <div
      className={`relative flex-1 rounded-xl border p-4 transition-all duration-300 ${
        isActive
          ? `border-${cfg.color}-500/40 bg-${cfg.color}-500/5 shadow-lg ${statusCfg.glow}`
          : "border-border/50 bg-card/60"
      }`}
    >
      {/* Active glow ring */}
      {isActive && agent.status === "working" && (
        <div
          className="absolute inset-0 rounded-xl opacity-20 pointer-events-none"
          style={{ boxShadow: `0 0 30px ${cfg.hex}` }}
        />
      )}

      {/* Header */}
      <div className="flex items-start justify-between mb-3">
        <div className="flex items-center gap-2">
          <div
            className="w-9 h-9 rounded-lg flex items-center justify-center text-lg font-bold border"
            style={{
              background: `${cfg.hex}18`,
              borderColor: `${cfg.hex}35`,
            }}
          >
            {cfg.icon}
          </div>
          <div>
            <div className="text-sm font-semibold text-foreground">{cfg.label}</div>
            <div className="text-xs text-muted-foreground font-mono">{agent.id}</div>
          </div>
        </div>

        {/* Status dot with pulse ring */}
        <div className="relative flex items-center justify-center w-5 h-5 mt-1">
          {agent.status === "working" && (
            <div className={`absolute w-5 h-5 rounded-full ${statusCfg.dot} opacity-30 animate-pulse-ring`} />
          )}
          <div className={`w-2.5 h-2.5 rounded-full ${statusCfg.dot}`} />
        </div>
      </div>

      {/* Status badge */}
      <div className="flex items-center gap-2 mb-3">
        <span className={`text-xs font-medium font-mono px-2 py-0.5 rounded-full border ${
          agent.status === "working" ? `bg-emerald-500/10 border-emerald-500/25 text-emerald-400` :
          agent.status === "completed" ? `bg-violet-500/10 border-violet-500/25 text-violet-400` :
          agent.status === "submitted" ? `bg-blue-500/10 border-blue-500/25 text-blue-400` :
          agent.status === "failed" ? `bg-red-500/10 border-red-500/25 text-red-400` :
          `bg-zinc-500/10 border-zinc-500/25 text-zinc-400`
        }`}>
          {statusCfg.label}
        </span>
        {lastSeenSec !== null && (
          <span className="text-xs text-muted-foreground">last seen {lastSeenSec}s ago</span>
        )}
      </div>

      {/* Current step */}
      <div className="min-h-[2rem]">
        {agent.currentStep ? (
          <p className="text-xs text-muted-foreground leading-relaxed line-clamp-2">{agent.currentStep}</p>
        ) : (
          <p className="text-xs text-muted-foreground/40 italic">Awaiting task…</p>
        )}
      </div>

      {/* Metrics */}
      {(agent.tokenCount > 0 || agent.latencyMs) && (
        <div className="mt-3 pt-3 border-t border-border/40 flex items-center gap-3">
          {agent.tokenCount > 0 && (
            <div className="flex items-center gap-1">
              <span className="text-xs text-muted-foreground">tokens</span>
              <span className="text-xs font-mono font-medium" style={{ color: cfg.hex }}>{agent.tokenCount}</span>
            </div>
          )}
          {agent.latencyMs && (
            <div className="flex items-center gap-1">
              <span className="text-xs text-muted-foreground">latency</span>
              <span className="text-xs font-mono font-medium" style={{ color: cfg.hex }}>{agent.latencyMs}ms</span>
            </div>
          )}
        </div>
      )}
    </div>
  );
}

interface PipelineArrowProps {
  active: boolean;
  color: string;
}

function PipelineArrow({ active, color }: PipelineArrowProps) {
  return (
    <div className="flex items-center justify-center w-10 flex-shrink-0 mt-[-1rem]">
      <svg width="40" height="24" viewBox="0 0 40 24" fill="none" className="overflow-visible">
        <defs>
          <marker id={`arrowhead-${color}`} markerWidth="6" markerHeight="6" refX="5" refY="3" orient="auto">
            <path d="M0,0 L0,6 L6,3 z" fill={active ? color : "#3f3f46"} />
          </marker>
        </defs>
        <line
          x1="2" y1="12" x2="32" y2="12"
          stroke={active ? color : "#3f3f46"}
          strokeWidth="1.5"
          strokeDasharray={active ? "4 3" : "none"}
          markerEnd={`url(#arrowhead-${color})`}
          style={active ? { animation: "flow-dash 0.8s linear infinite" } : {}}
        />
      </svg>
    </div>
  );
}

interface AgentMeshPanelProps {
  agents: Record<AgentId, AgentState>;
  run: RunState;
  pipelineStage: AgentDemoState["pipelineStage"];
}

export default function AgentMeshPanel({ agents, run, pipelineStage }: AgentMeshPanelProps) {
  const activeAgent = pipelineStage === "planner" ? "planner-agent" :
                      pipelineStage === "research" ? "research-agent" :
                      pipelineStage === "writer" ? "writer-agent" : null;

  const arrow1Active = pipelineStage === "research" || pipelineStage === "writer" || pipelineStage === "done";
  const arrow2Active = pipelineStage === "writer" || pipelineStage === "done";

  const runDurationSec = run.startedAt
    ? Math.round(((run.completedAt ?? Date.now()) - run.startedAt) / 1000)
    : null;

  return (
    <div className="rounded-xl border border-border/60 bg-card/40 p-4">
      {/* Panel header */}
      <div className="flex items-center justify-between mb-4">
        <div className="flex items-center gap-2">
          <div className="w-2 h-2 rounded-full bg-primary/60" />
          <h2 className="text-sm font-semibold text-foreground">Agent Mesh</h2>
          <span className="text-xs text-muted-foreground">Planner → Research → Writer</span>
        </div>
        <div className="flex items-center gap-3 text-xs text-muted-foreground">
          {run.runId && (
            <span className="font-mono bg-muted/50 px-2 py-0.5 rounded text-xs">{run.runId}</span>
          )}
          {runDurationSec !== null && run.status !== "idle" && (
            <span>{runDurationSec}s</span>
          )}
          {run.totalTokens > 0 && (
            <span>{run.totalTokens} tokens total</span>
          )}
          {run.status !== "idle" && (
            <span className={`px-2 py-0.5 rounded-full border text-xs font-medium ${
              run.status === "working" ? "bg-emerald-500/10 border-emerald-500/25 text-emerald-400" :
              run.status === "completed" ? "bg-violet-500/10 border-violet-500/25 text-violet-400" :
              run.status === "failed" ? "bg-red-500/10 border-red-500/25 text-red-400" :
              run.status === "cancelled" ? "bg-zinc-500/10 border-zinc-500/25 text-zinc-400" :
              "bg-blue-500/10 border-blue-500/25 text-blue-400"
            }`}>
              {run.status}
            </span>
          )}
        </div>
      </div>

      {/* Pipeline */}
      <div className="flex items-stretch gap-0">
        <AgentCard agent={agents["planner-agent"]} isActive={activeAgent === "planner-agent"} />
        <PipelineArrow active={arrow1Active} color="#8b5cf6" />
        <AgentCard agent={agents["research-agent"]} isActive={activeAgent === "research-agent"} />
        <PipelineArrow active={arrow2Active} color="#06b6d4" />
        <AgentCard agent={agents["writer-agent"]} isActive={activeAgent === "writer-agent"} />
      </div>

      {/* Active task info */}
      {run.userGoal && (
        <div className="mt-3 pt-3 border-t border-border/40 flex items-start gap-2">
          <span className="text-xs text-muted-foreground shrink-0 mt-0.5">Goal:</span>
          <span className="text-xs text-foreground/80 leading-relaxed">{run.userGoal}</span>
        </div>
      )}
    </div>
  );
}
