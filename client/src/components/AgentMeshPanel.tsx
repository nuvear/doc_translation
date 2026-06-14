import { useMemo } from "react";
import type { AgentState, AgentId, WorkflowGraph, BranchPath } from "../../../shared/agentTypes";
import { AGENT_META, BRANCH_META } from "../../../shared/agentTypes";
import type { RunState, AgentDemoState } from "@/hooks/useAgentState";
import { trpc } from "@/lib/trpc";
import { toast } from "sonner";

const STATUS_CONFIG = {
  idle:      { label: "idle",      dot: "bg-zinc-500",                          text: "text-zinc-400",   glow: "" },
  submitted: { label: "submitted", dot: "bg-blue-400 animate-status-pulse",     text: "text-blue-400",   glow: "shadow-blue-500/20" },
  working:   { label: "working",   dot: "bg-emerald-400 animate-heartbeat",     text: "text-emerald-400",glow: "shadow-emerald-500/30" },
  completed: { label: "completed", dot: "bg-violet-400",                        text: "text-violet-400", glow: "shadow-violet-500/20" },
  failed:    { label: "failed",    dot: "bg-red-400",                           text: "text-red-400",    glow: "shadow-red-500/20" },
  cancelled: { label: "cancelled", dot: "bg-zinc-400",                          text: "text-zinc-400",   glow: "" },
} as const;

interface AgentCardProps {
  agent: AgentState;
  isActive: boolean;
  nodeStatus?: string;
}

function AgentCard({ agent, isActive, nodeStatus }: AgentCardProps) {
  const meta = AGENT_META[agent.id];
  const statusCfg = STATUS_CONFIG[agent.status as keyof typeof STATUS_CONFIG] ?? STATUS_CONFIG.idle;
  const lastSeenSec = agent.lastSeenMs > 0 ? Math.round((Date.now() - agent.lastSeenMs) / 1000) : null;
  const loopCount = agent.loopCount ?? 0;

  return (
    <div
      className={`relative flex-1 min-w-0 rounded-xl border p-3 transition-all duration-300 ${
        isActive
          ? `border-[${meta.color}]/40 bg-card/80 shadow-lg`
          : nodeStatus === "skipped" ? "border-border/30 bg-card/20 opacity-40"
          : "border-border/50 bg-card/60"
      }`}
      style={isActive ? { borderColor: `${meta.color}40`, boxShadow: `0 0 0 1px ${meta.color}20` } : {}}
    >
      {/* Active glow */}
      {isActive && agent.status === "working" && (
        <div className="absolute inset-0 rounded-xl opacity-15 pointer-events-none" style={{ boxShadow: `0 0 28px ${meta.color}` }} />
      )}

      {/* Loop badge */}
      {loopCount > 0 && (
        <div className="absolute -top-2 -right-2 z-10 flex items-center gap-0.5 bg-amber-500/20 border border-amber-500/40 text-amber-300 text-[10px] font-mono px-1.5 py-0.5 rounded-full">
          ×{loopCount + 1}
        </div>
      )}

      {/* Header */}
      <div className="flex items-start justify-between mb-2">
        <div className="flex items-center gap-2 min-w-0">
          <div
            className="w-8 h-8 rounded-lg flex items-center justify-center text-base flex-shrink-0 border"
            style={{ background: `${meta.color}18`, borderColor: `${meta.color}35` }}
          >
            {meta.icon}
          </div>
          <div className="min-w-0">
            <div className="text-sm font-semibold text-foreground truncate">{meta.name}</div>
            <div className="text-[10px] text-muted-foreground font-mono truncate">{agent.id}</div>
          </div>
        </div>
        <div className="relative flex items-center justify-center w-5 h-5 mt-0.5 flex-shrink-0">
          {agent.status === "working" && (
            <div className={`absolute w-5 h-5 rounded-full ${statusCfg.dot} opacity-30 animate-pulse-ring`} />
          )}
          <div className={`w-2.5 h-2.5 rounded-full ${statusCfg.dot}`} />
        </div>
      </div>

      {/* Status badge */}
      <div className="flex items-center gap-1.5 mb-2 flex-wrap">
        <span className={`text-[10px] font-medium font-mono px-1.5 py-0.5 rounded-full border ${
          agent.status === "working"   ? "bg-emerald-500/10 border-emerald-500/25 text-emerald-400" :
          agent.status === "completed" ? "bg-violet-500/10 border-violet-500/25 text-violet-400" :
          agent.status === "submitted" ? "bg-blue-500/10 border-blue-500/25 text-blue-400" :
          agent.status === "failed"    ? "bg-red-500/10 border-red-500/25 text-red-400" :
          "bg-zinc-500/10 border-zinc-500/25 text-zinc-400"
        }`}>
          {statusCfg.label}
        </span>
        {lastSeenSec !== null && (
          <span className="text-[10px] text-muted-foreground">{lastSeenSec}s ago</span>
        )}
      </div>

      {/* Step */}
      <div className="min-h-[1.5rem]">
        {agent.currentStep ? (
          <p className="text-[10px] text-muted-foreground leading-relaxed line-clamp-2">{agent.currentStep}</p>
        ) : (
          <p className="text-[10px] text-muted-foreground/35 italic">Awaiting task…</p>
        )}
      </div>

      {/* Metrics */}
      {(agent.tokenCount > 0 || agent.latencyMs) && (
        <div className="mt-2 pt-2 border-t border-border/40 flex items-center gap-2">
          {agent.tokenCount > 0 && (
            <span className="text-[10px] font-mono" style={{ color: meta.color }}>{agent.tokenCount}t</span>
          )}
          {agent.latencyMs && (
            <span className="text-[10px] font-mono text-muted-foreground">{agent.latencyMs}ms</span>
          )}
        </div>
      )}
    </div>
  );
}

function HumanGateCard({ waiting, runId }: { waiting: boolean; runId: string | null }) {
  const resolveHumanInput = trpc.agent.resolveHumanInput.useMutation({
    onSuccess: () => toast.success("Response submitted"),
    onError: () => toast.error("Failed to submit response"),
  });

  return (
    <div className={`relative flex-1 min-w-0 rounded-xl border p-3 transition-all duration-300 ${
      waiting ? "border-violet-500/50 bg-violet-500/5 shadow-lg" : "border-border/50 bg-card/60 opacity-40"
    }`}>
      {waiting && (
        <div className="absolute inset-0 rounded-xl opacity-10 pointer-events-none" style={{ boxShadow: "0 0 28px #8b5cf6" }} />
      )}
      <div className="flex items-start justify-between mb-2">
        <div className="flex items-center gap-2">
          <div className="w-8 h-8 rounded-lg flex items-center justify-center text-base border border-violet-500/35 bg-violet-500/10">
            👤
          </div>
          <div>
            <div className="text-sm font-semibold text-foreground">Human Gate</div>
            <div className="text-[10px] text-muted-foreground font-mono">human-in-the-loop</div>
          </div>
        </div>
        <div className="relative flex items-center justify-center w-5 h-5 mt-0.5">
          {waiting && <div className="absolute w-5 h-5 rounded-full bg-violet-400 opacity-30 animate-pulse-ring" />}
          <div className={`w-2.5 h-2.5 rounded-full ${waiting ? "bg-violet-400 animate-heartbeat" : "bg-zinc-500"}`} />
        </div>
      </div>
      <div className="mb-2">
        <span className={`text-[10px] font-medium font-mono px-1.5 py-0.5 rounded-full border ${
          waiting ? "bg-violet-500/10 border-violet-500/25 text-violet-400" : "bg-zinc-500/10 border-zinc-500/25 text-zinc-400"
        }`}>
          {waiting ? "awaiting approval" : "pending"}
        </span>
      </div>
      {waiting && runId && (
        <div className="mt-2 flex gap-1.5">
          <button
            onClick={() => resolveHumanInput.mutate({ runId, approved: true })}
            disabled={resolveHumanInput.isPending}
            className="flex-1 text-[10px] font-medium py-1 rounded-lg bg-emerald-500/15 border border-emerald-500/30 text-emerald-400 hover:bg-emerald-500/25 transition-colors disabled:opacity-50"
          >
            ✓ Approve
          </button>
          <button
            onClick={() => resolveHumanInput.mutate({ runId, approved: false, note: "Rejected by user" })}
            disabled={resolveHumanInput.isPending}
            className="flex-1 text-[10px] font-medium py-1 rounded-lg bg-red-500/15 border border-red-500/30 text-red-400 hover:bg-red-500/25 transition-colors disabled:opacity-50"
          >
            ✗ Reject
          </button>
        </div>
      )}
    </div>
  );
}

function FlowArrow({ active, conditional, label, color }: { active: boolean; conditional?: boolean; label?: string; color: string }) {
  return (
    <div className="flex flex-col items-center justify-center w-8 flex-shrink-0 gap-0.5" style={{ marginTop: "-0.5rem" }}>
      <svg width="32" height="20" viewBox="0 0 32 20" fill="none" className="overflow-visible">
        <defs>
          <marker id={`arr-${color.replace("#", "")}`} markerWidth="5" markerHeight="5" refX="4" refY="2.5" orient="auto">
            <path d="M0,0 L0,5 L5,2.5 z" fill={active ? color : "#3f3f46"} />
          </marker>
        </defs>
        <line
          x1="2" y1="10" x2="26" y2="10"
          stroke={active ? color : "#3f3f46"}
          strokeWidth="1.5"
          strokeDasharray={conditional ? "3 2" : active ? "4 3" : "none"}
          markerEnd={`url(#arr-${color.replace("#", "")})`}
          style={active ? { animation: "flow-dash 0.8s linear infinite" } : {}}
        />
      </svg>
      {label && <span className="text-[8px] text-muted-foreground/50 font-mono leading-none">{label}</span>}
    </div>
  );
}

interface AgentMeshPanelProps {
  agents: Record<AgentId, AgentState>;
  run: RunState;
  pipelineStage: AgentDemoState["pipelineStage"];
  workflowGraph: WorkflowGraph | null;
}

export default function AgentMeshPanel({ agents, run, pipelineStage, workflowGraph }: AgentMeshPanelProps) {
  const branch = run.branch;
  const branchMeta = branch ? BRANCH_META[branch] : null;

  const runDurationSec = run.startedAt
    ? Math.round(((run.completedAt ?? Date.now()) - run.startedAt) / 1000)
    : null;

  // Determine which nodes to show based on workflow graph or branch
  const showVerifier   = branch === "low_confidence";
  const showCompliance = branch === "risky_output";
  const showHumanGate  = branch === "needs_approval";
  const showSimple     = branch === "simple_answer";

  // Get node status from graph
  const getNodeStatus = (nodeId: string) => workflowGraph?.nodes.find(n => n.id === nodeId)?.status ?? "pending";

  // Active agent for highlighting
  const activeAgent = pipelineStage === "planner"    ? "planner-agent" :
                      pipelineStage === "research"   ? "research-agent" :
                      pipelineStage === "writer"     ? "writer-agent" :
                      pipelineStage === "verifier"   ? "verifier-agent" :
                      pipelineStage === "compliance" ? "compliance-agent" : null;

  const arrow1Active = ["research", "verifier", "writer", "compliance", "done"].includes(pipelineStage);
  const arrow2Active = ["writer", "compliance", "done"].includes(pipelineStage);
  const arrowVerifierActive = ["writer", "done"].includes(pipelineStage);
  const arrowComplianceActive = pipelineStage === "compliance" || pipelineStage === "done";

  return (
    <div className="rounded-xl border border-border/60 bg-card/40 p-4">
      {/* Header */}
      <div className="flex items-center justify-between mb-3 flex-wrap gap-2">
        <div className="flex items-center gap-2">
          <div className="w-2 h-2 rounded-full bg-primary/60" />
          <h2 className="text-sm font-semibold text-foreground">Agent Mesh</h2>
          {!branch && <span className="text-xs text-muted-foreground">Dynamic workflow — branch selected at runtime</span>}
        </div>
        <div className="flex items-center gap-2 flex-wrap">
          {/* Branch badge */}
          {branchMeta && (
            <div
              className="flex items-center gap-1.5 px-2 py-0.5 rounded-full border text-xs font-medium"
              style={{ background: `${branchMeta.color}18`, borderColor: `${branchMeta.color}40`, color: branchMeta.color }}
            >
              <span>⚡</span>
              <span>{branchMeta.label}</span>
              {run.branchConfidence && (
                <span className="opacity-60 text-[10px]">{(run.branchConfidence * 100).toFixed(0)}%</span>
              )}
            </div>
          )}
          {run.runId && (
            <span className="font-mono bg-muted/50 px-2 py-0.5 rounded text-xs text-muted-foreground">{run.runId}</span>
          )}
          {runDurationSec !== null && run.status !== "idle" && (
            <span className="text-xs text-muted-foreground">{runDurationSec}s</span>
          )}
          {run.status !== "idle" && (
            <span className={`px-2 py-0.5 rounded-full border text-xs font-medium ${
              run.status === "working"   ? "bg-emerald-500/10 border-emerald-500/25 text-emerald-400" :
              run.status === "completed" ? "bg-violet-500/10 border-violet-500/25 text-violet-400" :
              run.status === "failed"    ? "bg-red-500/10 border-red-500/25 text-red-400" :
              run.status === "cancelled" ? "bg-zinc-500/10 border-zinc-500/25 text-zinc-400" :
              "bg-blue-500/10 border-blue-500/25 text-blue-400"
            }`}>
              {run.status}
            </span>
          )}
        </div>
      </div>

      {/* Branch reasoning */}
      {run.branchReasoning && (
        <div className="mb-3 px-3 py-2 rounded-lg bg-muted/30 border border-border/40">
          <span className="text-[10px] text-muted-foreground">Planner reasoning: </span>
          <span className="text-[10px] text-foreground/70">{run.branchReasoning}</span>
        </div>
      )}

      {/* Pipeline — simple_answer: only Planner */}
      {showSimple && (
        <div className="flex items-stretch gap-0">
          <AgentCard agent={agents["planner-agent"]} isActive={activeAgent === "planner-agent"} nodeStatus={getNodeStatus("planner-agent")} />
          <div className="flex-1 flex items-center justify-center">
            <span className="text-xs text-muted-foreground/50 italic">Direct answer — no downstream agents</span>
          </div>
        </div>
      )}

      {/* Pipeline — needs_research (default) */}
      {(!branch || branch === "needs_research") && (
        <div className="flex items-stretch gap-0">
          <AgentCard agent={agents["planner-agent"]} isActive={activeAgent === "planner-agent"} nodeStatus={getNodeStatus("planner-agent")} />
          <FlowArrow active={arrow1Active} color="#8b5cf6" label="A2A" />
          <AgentCard agent={agents["research-agent"]} isActive={activeAgent === "research-agent"} nodeStatus={getNodeStatus("research-agent")} />
          <FlowArrow active={arrow2Active} color="#06b6d4" label="A2A" />
          <AgentCard agent={agents["writer-agent"]} isActive={activeAgent === "writer-agent"} nodeStatus={getNodeStatus("writer-agent")} />
        </div>
      )}

      {/* Pipeline — low_confidence: Planner → Research → Verifier ⟳ → Writer */}
      {showVerifier && (
        <div className="space-y-2">
          <div className="flex items-stretch gap-0">
            <AgentCard agent={agents["planner-agent"]} isActive={activeAgent === "planner-agent"} nodeStatus={getNodeStatus("planner-agent")} />
            <FlowArrow active={arrow1Active} color="#8b5cf6" label="A2A" />
            <AgentCard agent={agents["research-agent"]} isActive={activeAgent === "research-agent"} nodeStatus={getNodeStatus("research-agent")} />
            <FlowArrow active={arrowVerifierActive || pipelineStage === "verifier"} color="#10b981" label="verify" />
            <AgentCard agent={agents["verifier-agent"]} isActive={activeAgent === "verifier-agent"} nodeStatus={getNodeStatus("verifier-agent")} />
            <FlowArrow active={arrowVerifierActive} color="#f59e0b" label="pass" conditional />
            <AgentCard agent={agents["writer-agent"]} isActive={activeAgent === "writer-agent"} nodeStatus={getNodeStatus("writer-agent")} />
          </div>
          {(agents["verifier-agent"].loopCount ?? 0) > 0 && (
            <div className="flex items-center gap-2 px-2">
              <div className="w-2 h-2 rounded-full bg-amber-400 animate-pulse" />
              <span className="text-[10px] text-amber-400 font-mono">Loop-back triggered — Research re-running (iteration {(agents["verifier-agent"].loopCount ?? 0) + 1})</span>
            </div>
          )}
        </div>
      )}

      {/* Pipeline — needs_approval: Planner → Research → Human Gate → Writer */}
      {showHumanGate && (
        <div className="flex items-stretch gap-0">
          <AgentCard agent={agents["planner-agent"]} isActive={activeAgent === "planner-agent"} nodeStatus={getNodeStatus("planner-agent")} />
          <FlowArrow active={arrow1Active} color="#8b5cf6" label="A2A" />
          <AgentCard agent={agents["research-agent"]} isActive={activeAgent === "research-agent"} nodeStatus={getNodeStatus("research-agent")} />
          <FlowArrow active={pipelineStage === "human-gate" || arrow2Active} color="#8b5cf6" label="await" />
          <HumanGateCard waiting={run.awaitingHumanInput} runId={run.runId} />
          <FlowArrow active={arrow2Active} color="#f59e0b" label="approved" conditional />
          <AgentCard agent={agents["writer-agent"]} isActive={activeAgent === "writer-agent"} nodeStatus={getNodeStatus("writer-agent")} />
        </div>
      )}

      {/* Pipeline — risky_output: Planner → Research → Writer → Compliance ⟳ */}
      {showCompliance && (
        <div className="space-y-2">
          <div className="flex items-stretch gap-0">
            <AgentCard agent={agents["planner-agent"]} isActive={activeAgent === "planner-agent"} nodeStatus={getNodeStatus("planner-agent")} />
            <FlowArrow active={arrow1Active} color="#8b5cf6" label="A2A" />
            <AgentCard agent={agents["research-agent"]} isActive={activeAgent === "research-agent"} nodeStatus={getNodeStatus("research-agent")} />
            <FlowArrow active={arrow2Active} color="#06b6d4" label="A2A" />
            <AgentCard agent={agents["writer-agent"]} isActive={activeAgent === "writer-agent"} nodeStatus={getNodeStatus("writer-agent")} />
            <FlowArrow active={arrowComplianceActive} color="#ef4444" label="scan" />
            <AgentCard agent={agents["compliance-agent"]} isActive={activeAgent === "compliance-agent"} nodeStatus={getNodeStatus("compliance-agent")} />
          </div>
          {(agents["compliance-agent"].loopCount ?? 0) > 0 && (
            <div className="flex items-center gap-2 px-2">
              <div className="w-2 h-2 rounded-full bg-red-400 animate-pulse" />
              <span className="text-[10px] text-red-400 font-mono">Compliance flagged — Writer retrying (iteration {(agents["compliance-agent"].loopCount ?? 0) + 1})</span>
            </div>
          )}
        </div>
      )}

      {/* Goal */}
      {run.userGoal && (
        <div className="mt-3 pt-3 border-t border-border/40 flex items-start gap-2">
          <span className="text-xs text-muted-foreground shrink-0 mt-0.5">Goal:</span>
          <span className="text-xs text-foreground/80 leading-relaxed">{run.userGoal}</span>
        </div>
      )}
    </div>
  );
}
