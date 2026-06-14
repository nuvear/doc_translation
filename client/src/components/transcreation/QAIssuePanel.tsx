import { useState } from "react";
import { AlertTriangle, AlertCircle, Info, CheckCircle, ChevronDown, ChevronUp, Wrench } from "lucide-react";
import { Badge } from "@/components/ui/badge";

export interface QAIssue {
  id: string;
  regionId: string;
  pageNumber: number;
  type: string;
  severity: "critical" | "high" | "medium" | "low" | "info";
  description: string;
  sourceSnippet?: string | null;
  targetSnippet?: string | null;
  suggestedFix?: string | null;
  resolved?: boolean | null;
}

interface QAIssuePanelProps {
  issues: QAIssue[];
  onResolve?: (issueId: string) => void;
}

const SEVERITY_CONFIG = {
  critical: {
    icon: AlertCircle,
    label: "Critical",
    color: "text-red-400",
    bg: "bg-red-500/10",
    border: "border-red-500/30",
    badgeClass: "border-red-500/40 text-red-400",
  },
  high: {
    icon: AlertTriangle,
    label: "High",
    color: "text-orange-400",
    bg: "bg-orange-500/10",
    border: "border-orange-500/30",
    badgeClass: "border-orange-500/40 text-orange-400",
  },
  medium: {
    icon: AlertTriangle,
    label: "Medium",
    color: "text-amber-400",
    bg: "bg-amber-500/10",
    border: "border-amber-500/30",
    badgeClass: "border-amber-500/40 text-amber-400",
  },
  low: {
    icon: Info,
    label: "Low",
    color: "text-emerald-400",
    bg: "bg-emerald-500/10",
    border: "border-emerald-500/30",
    badgeClass: "border-emerald-500/40 text-emerald-400",
  },
  info: {
    icon: Info,
    label: "Info",
    color: "text-sky-400",
    bg: "bg-sky-500/10",
    border: "border-sky-500/30",
    badgeClass: "border-sky-500/40 text-sky-400",
  },
} as const;

const ISSUE_TYPE_LABELS: Record<string, string> = {
  mistranslation: "Mistranslation",
  omission: "Omission",
  addition: "Addition",
  terminology: "Terminology",
  fluency: "Fluency",
  style: "Style",
  formatting: "Formatting",
  number_mismatch: "Number Mismatch",
  punctuation: "Punctuation",
  tone: "Tone",
  overflow: "Overflow",
  untranslated: "Untranslated",
};

function IssueCard({ issue, onResolve }: { issue: QAIssue; onResolve?: (id: string) => void }) {
  const [expanded, setExpanded] = useState(false);
  const cfg = SEVERITY_CONFIG[issue.severity] ?? SEVERITY_CONFIG.info;
  const Icon = cfg.icon;

  return (
    <div
      className={`rounded-lg border overflow-hidden transition-all duration-200 ${
        issue.resolved
          ? "border-border/40 bg-card/40 opacity-60"
          : `${cfg.border} ${cfg.bg}`
      }`}
    >
      <div
        className="flex items-start gap-3 p-3 cursor-pointer select-none"
        onClick={() => setExpanded(!expanded)}
      >
        <Icon className={`w-4 h-4 mt-0.5 flex-shrink-0 ${issue.resolved ? "text-muted-foreground" : cfg.color}`} />
        <div className="flex-1 min-w-0">
          <div className="flex items-center gap-2 flex-wrap">
            <Badge variant="outline" className={`text-xs ${issue.resolved ? "border-border text-muted-foreground" : cfg.badgeClass}`}>
              {cfg.label}
            </Badge>
            <Badge variant="outline" className="text-xs text-muted-foreground">
              {ISSUE_TYPE_LABELS[issue.type] ?? issue.type}
            </Badge>
            <span className="text-xs text-muted-foreground font-mono">p{issue.pageNumber}</span>
            {issue.resolved && (
              <Badge variant="outline" className="text-xs border-emerald-500/40 text-emerald-400">
                resolved
              </Badge>
            )}
          </div>
          <p className="text-sm text-foreground/80 mt-1 leading-snug">{issue.description}</p>
        </div>
        <button className="text-muted-foreground hover:text-foreground transition-colors flex-shrink-0">
          {expanded ? <ChevronUp className="w-4 h-4" /> : <ChevronDown className="w-4 h-4" />}
        </button>
      </div>

      {expanded && (
        <div className="border-t border-border/40 px-3 pb-3 pt-2 space-y-2 animate-fade-in-up">
          {issue.sourceSnippet && (
            <div>
              <div className="text-xs text-muted-foreground mb-1">Source snippet:</div>
              <p className="text-xs font-mono bg-background/50 rounded px-2 py-1.5 text-foreground/70 border border-border/40">
                {issue.sourceSnippet}
              </p>
            </div>
          )}
          {issue.targetSnippet && (
            <div>
              <div className="text-xs text-muted-foreground mb-1">Target snippet:</div>
              <p className="text-xs font-mono bg-background/50 rounded px-2 py-1.5 text-foreground/70 border border-border/40">
                {issue.targetSnippet}
              </p>
            </div>
          )}
          {issue.suggestedFix && (
            <div>
              <div className="text-xs text-muted-foreground mb-1 flex items-center gap-1">
                <Wrench className="w-3 h-3" /> Suggested fix:
              </div>
              <p className="text-xs bg-emerald-500/10 border border-emerald-500/20 rounded px-2 py-1.5 text-emerald-300">
                {issue.suggestedFix}
              </p>
            </div>
          )}
          {!issue.resolved && onResolve && (
            <div className="flex justify-end pt-1">
              <button
                onClick={(e) => { e.stopPropagation(); onResolve(issue.id); }}
                className="flex items-center gap-1.5 text-xs px-3 py-1.5 rounded border border-emerald-500/40 text-emerald-400 hover:bg-emerald-500/10 transition-colors"
              >
                <CheckCircle className="w-3 h-3" /> Mark Resolved
              </button>
            </div>
          )}
        </div>
      )}
    </div>
  );
}

export default function QAIssuePanel({ issues, onResolve }: QAIssuePanelProps) {
  const [severityFilter, setSeverityFilter] = useState<string>("all");
  const [showResolved, setShowResolved] = useState(false);

  const severityCounts = (["critical", "high", "medium", "low", "info"] as const).reduce(
    (acc, s) => ({ ...acc, [s]: issues.filter((i) => i.severity === s && !i.resolved).length }),
    {} as Record<string, number>
  );

  const filtered = issues.filter((i) => {
    if (!showResolved && i.resolved) return false;
    if (severityFilter !== "all" && i.severity !== severityFilter) return false;
    return true;
  });

  const openCount = issues.filter((i) => !i.resolved).length;
  const resolvedCount = issues.filter((i) => i.resolved).length;

  if (issues.length === 0) {
    return (
      <div className="flex flex-col items-center justify-center py-16 text-muted-foreground">
        <CheckCircle className="w-8 h-8 mb-3 opacity-40" />
        <p className="text-sm">No QA issues found.</p>
        <p className="text-xs mt-1">The QA agent has not run yet, or found no issues.</p>
      </div>
    );
  }

  return (
    <div className="flex flex-col gap-4">
      {/* Summary bar */}
      <div className="grid grid-cols-5 gap-2">
        {(["critical", "high", "medium", "low", "info"] as const).map((s) => {
          const cfg = SEVERITY_CONFIG[s];
          const count = severityCounts[s] ?? 0;
          return (
            <button
              key={s}
              onClick={() => setSeverityFilter(severityFilter === s ? "all" : s)}
              className={`rounded-lg border p-2 text-center transition-all ${
                severityFilter === s
                  ? `${cfg.border} ${cfg.bg}`
                  : "border-border bg-card hover:border-border/80"
              }`}
            >
              <div className={`text-lg font-bold font-mono ${cfg.color}`}>{count}</div>
              <div className="text-xs text-muted-foreground">{cfg.label}</div>
            </button>
          );
        })}
      </div>

      {/* Controls */}
      <div className="flex items-center gap-3">
        <span className="text-xs text-muted-foreground">
          {openCount} open · {resolvedCount} resolved
        </span>
        <label className="flex items-center gap-1.5 text-xs text-muted-foreground cursor-pointer ml-auto">
          <input
            type="checkbox"
            checked={showResolved}
            onChange={(e) => setShowResolved(e.target.checked)}
            className="w-3 h-3 accent-emerald-500"
          />
          Show resolved
        </label>
      </div>

      {/* Issue list */}
      <div className="flex flex-col gap-2">
        {filtered.length === 0 ? (
          <div className="text-center py-8 text-muted-foreground text-sm">
            No issues match the current filter.
          </div>
        ) : (
          filtered.map((issue) => (
            <IssueCard key={issue.id} issue={issue} onResolve={onResolve} />
          ))
        )}
      </div>
    </div>
  );
}
