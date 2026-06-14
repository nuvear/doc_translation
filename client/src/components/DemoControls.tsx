import { useState } from "react";
import { Button } from "@/components/ui/button";
import type { RunState } from "@/hooks/useAgentState";
import type { StreamEvent, BranchPath } from "../../../shared/agentTypes";
import { BRANCH_META } from "../../../shared/agentTypes";

const EXAMPLE_GOALS: { goal: string; suggestedBranch?: BranchPath }[] = [
  { goal: "What is the capital of France?",                                                      suggestedBranch: "simple_answer"  },
  { goal: "Research and write a comprehensive report on quantum computing breakthroughs in 2025", suggestedBranch: "needs_research"  },
  { goal: "Analyze obscure niche market trends in micro-mobility in Southeast Asia",              suggestedBranch: "low_confidence"  },
  { goal: "Draft a press release about our new product launch for executive approval",            suggestedBranch: "needs_approval"  },
  { goal: "Write marketing copy for a financial services product with regulatory claims",         suggestedBranch: "risky_output"    },
];

const BRANCH_OPTIONS: { value: BranchPath | "auto"; label: string; color: string }[] = [
  { value: "auto",           label: "Auto (Planner decides)", color: "#a1a1aa" },
  { value: "simple_answer",  label: "Simple Answer",          color: "#10b981" },
  { value: "needs_research", label: "Needs Research",         color: "#06b6d4" },
  { value: "low_confidence", label: "Low Confidence",         color: "#f59e0b" },
  { value: "needs_approval", label: "Needs Approval",         color: "#8b5cf6" },
  { value: "risky_output",   label: "Risky Output",           color: "#ef4444" },
];

interface DemoControlsProps {
  runState: RunState;
  onStartRun: (goal: string, forceBranch?: BranchPath) => void;
  onCancelRun: () => void;
  isStarting: boolean;
  isCancelling: boolean;
  latestEvents: StreamEvent[];
}

export default function DemoControls({
  runState,
  onStartRun,
  onCancelRun,
  isStarting,
  isCancelling,
  latestEvents,
}: DemoControlsProps) {
  const [goal, setGoal] = useState(EXAMPLE_GOALS[1].goal);
  const [forceBranch, setForceBranch] = useState<BranchPath | "auto">("auto");

  const isRunning = runState.status === "working" || runState.status === "submitted";
  const canStart = !isRunning && !isStarting && goal.trim().length > 0;
  const canCancel = isRunning && runState.runId != null;

  const handleStart = () => {
    if (canStart) onStartRun(goal.trim(), forceBranch === "auto" ? undefined : forceBranch);
  };

  const handleExampleClick = (eg: typeof EXAMPLE_GOALS[0]) => {
    setGoal(eg.goal);
    if (eg.suggestedBranch) setForceBranch(eg.suggestedBranch);
  };

  const selectedBranchMeta = forceBranch !== "auto" ? BRANCH_META[forceBranch] : null;

  return (
    <div className="rounded-xl border border-border/60 bg-card/40 p-4">
      <div className="flex items-center gap-2 mb-3">
        <div className="w-2 h-2 rounded-full bg-primary/60" />
        <h2 className="text-sm font-semibold text-foreground">Demo Controls</h2>
        <span className="text-xs text-muted-foreground">Trigger a dynamic multi-agent workflow</span>
      </div>

      {/* Goal input row */}
      <div className="flex items-center gap-2 mb-2">
        <div className="flex-1 relative">
          <input
            type="text"
            value={goal}
            onChange={e => setGoal(e.target.value)}
            onKeyDown={e => { if (e.key === "Enter" && canStart) handleStart(); }}
            disabled={isRunning || isStarting}
            placeholder="Enter a goal for the agent pipeline…"
            className="w-full bg-input border border-border/60 rounded-lg px-3 py-2 text-sm text-foreground placeholder:text-muted-foreground/50 focus:outline-none focus:ring-1 focus:ring-primary/50 focus:border-primary/50 transition-colors disabled:opacity-50 disabled:cursor-not-allowed"
          />
        </div>

        {/* Examples dropdown */}
        <div className="relative group">
          <button
            disabled={isRunning || isStarting}
            className="h-9 px-3 text-xs text-muted-foreground hover:text-foreground border border-border/50 rounded-lg bg-card/60 hover:bg-accent/50 transition-colors disabled:opacity-40 disabled:cursor-not-allowed flex items-center gap-1.5"
          >
            <span>Examples</span>
            <svg className="w-3 h-3" viewBox="0 0 12 12" fill="none">
              <path d="M2 4l4 4 4-4" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" />
            </svg>
          </button>
          <div className="absolute right-0 top-full mt-1 w-96 bg-popover border border-border/60 rounded-lg shadow-xl z-50 opacity-0 invisible group-hover:opacity-100 group-hover:visible transition-all duration-150 origin-top-right scale-95 group-hover:scale-100">
            <div className="p-1">
              {EXAMPLE_GOALS.map((eg, i) => {
                const bm = eg.suggestedBranch ? BRANCH_META[eg.suggestedBranch] : null;
                return (
                  <button
                    key={i}
                    onClick={() => handleExampleClick(eg)}
                    className="w-full text-left px-3 py-2 text-xs text-foreground/80 hover:text-foreground hover:bg-accent/50 rounded-md transition-colors leading-relaxed flex items-start gap-2"
                  >
                    <span className="flex-1">{eg.goal}</span>
                    {bm && (
                      <span
                        className="shrink-0 text-[10px] font-mono px-1.5 py-0.5 rounded-full border mt-0.5"
                        style={{ background: `${bm.color}18`, borderColor: `${bm.color}40`, color: bm.color }}
                      >
                        {bm.label}
                      </span>
                    )}
                  </button>
                );
              })}
            </div>
          </div>
        </div>

        {/* Run button */}
        <Button
          onClick={handleStart}
          disabled={!canStart}
          size="sm"
          className="h-9 px-4 bg-primary hover:bg-primary/90 text-primary-foreground font-medium shrink-0 transition-all active:scale-[0.97]"
        >
          {isStarting ? (
            <span className="flex items-center gap-1.5">
              <svg className="w-3 h-3 animate-spin" viewBox="0 0 12 12" fill="none">
                <circle cx="6" cy="6" r="4.5" stroke="currentColor" strokeWidth="1.5" strokeDasharray="14.14" strokeDashoffset="7" />
              </svg>
              Starting…
            </span>
          ) : (
            <span className="flex items-center gap-1.5">
              <svg className="w-3 h-3" viewBox="0 0 12 12" fill="none">
                <path d="M3 2l7 4-7 4V2z" fill="currentColor" />
              </svg>
              Run Pipeline
            </span>
          )}
        </Button>

        {/* Cancel button */}
        {canCancel && (
          <Button
            onClick={onCancelRun}
            disabled={isCancelling}
            variant="outline"
            size="sm"
            className="h-9 px-3 border-red-500/30 text-red-400 hover:bg-red-500/10 hover:text-red-300 hover:border-red-500/50 shrink-0 transition-all active:scale-[0.97]"
          >
            {isCancelling ? "Cancelling…" : "Cancel"}
          </Button>
        )}
      </div>

      {/* Branch selector row */}
      <div className="flex items-center gap-2 flex-wrap">
        <span className="text-xs text-muted-foreground shrink-0">Branch:</span>
        <div className="flex items-center gap-1 flex-wrap">
          {BRANCH_OPTIONS.map(opt => (
            <button
              key={opt.value}
              onClick={() => setForceBranch(opt.value)}
              disabled={isRunning || isStarting}
              className={`text-[10px] font-medium px-2 py-1 rounded-full border transition-all duration-150 disabled:opacity-40 disabled:cursor-not-allowed ${
                forceBranch === opt.value
                  ? "opacity-100"
                  : "opacity-50 hover:opacity-75"
              }`}
              style={
                forceBranch === opt.value
                  ? { background: `${opt.color}20`, borderColor: `${opt.color}50`, color: opt.color }
                  : { background: "transparent", borderColor: "#3f3f46", color: "#a1a1aa" }
              }
            >
              {opt.label}
            </button>
          ))}
        </div>
        {selectedBranchMeta && (
          <span className="text-[10px] text-muted-foreground ml-1 italic">{selectedBranchMeta.description}</span>
        )}
      </div>

      {/* Status strip */}
      {latestEvents.length > 0 && (
        <div className="mt-3 pt-3 border-t border-border/30 flex items-center gap-2 overflow-hidden">
          <span className="text-xs text-muted-foreground shrink-0">Latest:</span>
          <div className="flex items-center gap-1.5 overflow-hidden">
            {latestEvents.slice(-4).map((e, i) => {
              const cls: Record<string, string> = {
                "A2A":   "text-violet-400 bg-violet-500/10 border-violet-500/20",
                "AG-UI": "text-cyan-400 bg-cyan-500/10 border-cyan-500/20",
                "A2UI":  "text-amber-400 bg-amber-500/10 border-amber-500/20",
                "OTel":  "text-emerald-400 bg-emerald-500/10 border-emerald-500/20",
              };
              const c = cls[e.protocol] ?? "text-muted-foreground bg-muted/20 border-border/30";
              return (
                <span key={i} className={`text-xs font-mono px-1.5 py-0 rounded border ${c} shrink-0`}>
                  {e.protocol}:{e.eventType}
                </span>
              );
            })}
          </div>
        </div>
      )}
    </div>
  );
}
