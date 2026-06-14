import { AlertTriangle, RefreshCw, CheckCircle, XCircle, Clock } from "lucide-react";
import type { RecoveryEvent, TranscreationAgentId } from "../../../../shared/transcreationTypes";
import { TRANSCREATION_AGENT_META } from "../../../../shared/transcreationTypes";

interface RecoveryBannerProps {
  agentId: TranscreationAgentId;
  banner?: { action: string; attempt: number; reason: string };
  isStalled: boolean;
  heartbeatAge?: number; // ms since last heartbeat
}

const ACTION_LABELS: Record<string, string> = {
  retry_with_backoff: "Retrying with backoff",
  retry_with_simplified_prompt: "Retrying with simplified prompt",
  use_cached_checkpoint: "Restoring from checkpoint",
  skip_and_continue: "Skipping and continuing",
  escalate_to_human: "Escalating to human review",
  abort_job: "Aborting job",
};

export function RecoveryBanner({ agentId, banner, isStalled, heartbeatAge }: RecoveryBannerProps) {
  const meta = TRANSCREATION_AGENT_META[agentId];

  if (!banner && !isStalled) return null;

  if (isStalled && !banner) {
    return (
      <div className="flex items-center gap-2 px-3 py-2 rounded-lg bg-amber-500/10 border border-amber-500/30 text-amber-400 text-xs">
        <Clock className="w-3.5 h-3.5 shrink-0 animate-pulse" />
        <span>
          <span className="font-semibold">{meta.name}</span> may be stalled
          {heartbeatAge ? ` — no heartbeat for ${Math.round(heartbeatAge / 1000)}s` : ""}
        </span>
      </div>
    );
  }

  if (!banner) return null;

  return (
    <div className="flex items-start gap-2 px-3 py-2 rounded-lg bg-orange-500/10 border border-orange-500/30 text-orange-300 text-xs">
      <RefreshCw className="w-3.5 h-3.5 shrink-0 mt-0.5 animate-spin" />
      <div className="flex flex-col gap-0.5">
        <span className="font-semibold text-orange-200">
          {meta.name} — {ACTION_LABELS[banner.action] ?? banner.action} (attempt {banner.attempt}/3)
        </span>
        <span className="text-orange-400/80 truncate max-w-xs">{banner.reason}</span>
      </div>
    </div>
  );
}

interface RecoveryHistoryPanelProps {
  history: RecoveryEvent[];
}

const OUTCOME_ICON = {
  success: <CheckCircle className="w-3.5 h-3.5 text-emerald-400" />,
  failed: <XCircle className="w-3.5 h-3.5 text-red-400" />,
  escalated: <AlertTriangle className="w-3.5 h-3.5 text-amber-400" />,
};

export function RecoveryHistoryPanel({ history }: RecoveryHistoryPanelProps) {
  if (history.length === 0) {
    return (
      <div className="flex flex-col items-center justify-center py-8 text-slate-500 text-sm gap-2">
        <CheckCircle className="w-8 h-8 text-emerald-500/40" />
        <span>No recovery events — workflow ran cleanly</span>
      </div>
    );
  }

  return (
    <div className="flex flex-col gap-1.5">
      {history.map((entry, i) => {
        const meta = TRANSCREATION_AGENT_META[entry.agentId];
        return (
          <div
            key={i}
            className="flex items-start gap-3 px-3 py-2 rounded-lg bg-slate-800/60 border border-slate-700/40 text-xs"
          >
            <div className="mt-0.5">{OUTCOME_ICON[entry.outcome]}</div>
            <div className="flex flex-col gap-0.5 min-w-0">
              <div className="flex items-center gap-2">
                <span
                  className="font-semibold"
                  style={{ color: meta.color }}
                >
                  {meta.name}
                </span>
                <span className="text-slate-400">·</span>
                <span className="text-slate-300">{entry.step}</span>
                <span className="text-slate-400">·</span>
                <span className="text-slate-400">attempt {entry.attempt}</span>
                {entry.durationMs && (
                  <>
                    <span className="text-slate-400">·</span>
                    <span className="text-slate-500">{Math.round(entry.durationMs)}ms</span>
                  </>
                )}
              </div>
              <div className="text-slate-400 truncate">
                <span className="text-slate-500">{entry.failureType}:</span>{" "}
                {entry.failureReason}
              </div>
              <div className="text-slate-500">
                → {ACTION_LABELS[entry.recoveryAction] ?? entry.recoveryAction}
                {entry.outcome === "success" && (
                  <span className="text-emerald-400 ml-1">✓ recovered</span>
                )}
                {entry.outcome === "escalated" && (
                  <span className="text-amber-400 ml-1">⚠ escalated to human</span>
                )}
              </div>
            </div>
          </div>
        );
      })}
    </div>
  );
}
