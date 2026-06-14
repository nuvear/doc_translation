import { BarChart2, Activity, FileText, Clock } from "lucide-react";
import { Badge } from "@/components/ui/badge";

export interface OtelSpan {
  spanId: string;
  traceId: string;
  parentSpanId?: string | null;
  agentId: string;
  operationName: string;
  status: "ok" | "error" | "unset";
  startTimeMs: number;
  endTimeMs?: number | null;
  durationMs?: number | null;
  attributes?: Record<string, unknown> | null;
  events?: Array<{ name: string; timestampMs: number; attributes?: Record<string, unknown> }> | null;
}

interface TranscreationOtelPanelProps {
  spans: OtelSpan[];
  jobStartMs?: number;
}

const AGENT_COLORS: Record<string, { bar: string; text: string }> = {
  "orchestrator":      { bar: "bg-violet-500", text: "text-violet-400" },
  "layout-agent":      { bar: "bg-sky-500",    text: "text-sky-400" },
  "context-agent":     { bar: "bg-amber-500",  text: "text-amber-400" },
  "translation-agent": { bar: "bg-emerald-500",text: "text-emerald-400" },
  "wordsmith-agent":   { bar: "bg-purple-500", text: "text-purple-400" },
  "qa-agent":          { bar: "bg-pink-500",   text: "text-pink-400" },
  "renderer-agent":    { bar: "bg-orange-500", text: "text-orange-400" },
};

const AGENT_LABELS: Record<string, string> = {
  "orchestrator":      "Orchestrator",
  "layout-agent":      "Layout",
  "context-agent":     "Context",
  "translation-agent": "Translate",
  "wordsmith-agent":   "Wordsmith",
  "qa-agent":          "QA",
  "renderer-agent":    "Render",
};

function formatMs(ms: number): string {
  if (ms < 1000) return `${Math.round(ms)}ms`;
  return `${(ms / 1000).toFixed(2)}s`;
}

function SpanRow({
  span,
  minTs,
  totalDuration,
  depth,
}: {
  span: OtelSpan;
  minTs: number;
  totalDuration: number;
  depth: number;
}) {
  const colors = AGENT_COLORS[span.agentId] ?? { bar: "bg-muted", text: "text-muted-foreground" };
  const startOffset = span.startTimeMs - minTs;
  const duration = span.durationMs ?? (span.endTimeMs ? span.endTimeMs - span.startTimeMs : 0);
  const leftPct = totalDuration > 0 ? (startOffset / totalDuration) * 100 : 0;
  const widthPct = totalDuration > 0 ? Math.max(0.5, (duration / totalDuration) * 100) : 0.5;
  const isError = span.status === "error";

  return (
    <div className="flex items-center gap-2 py-1 group">
      {/* Label */}
      <div
        className="flex-shrink-0 flex items-center gap-1 text-xs"
        style={{ paddingLeft: `${depth * 16}px`, width: "180px" }}
      >
        {depth > 0 && <span className="text-border">└</span>}
        <span className={`truncate ${colors.text}`}>
          {span.operationName}
        </span>
      </div>

      {/* Waterfall bar */}
      <div className="flex-1 relative h-5 bg-muted/20 rounded overflow-hidden">
        <div
          className={`absolute top-0 h-full rounded ${isError ? "bg-red-500" : colors.bar} opacity-80`}
          style={{ left: `${leftPct}%`, width: `${widthPct}%` }}
        />
      </div>

      {/* Duration */}
      <div className="flex-shrink-0 w-16 text-right">
        <span className={`text-xs font-mono ${isError ? "text-red-400" : "text-muted-foreground"}`}>
          {duration > 0 ? formatMs(duration) : "…"}
        </span>
      </div>

      {/* Status */}
      <div className="flex-shrink-0 w-12 text-right">
        {isError && <Badge variant="outline" className="text-[10px] px-1 border-red-500/40 text-red-400">err</Badge>}
        {span.status === "ok" && !span.endTimeMs && (
          <span className="w-1.5 h-1.5 rounded-full bg-sky-400 animate-status-pulse inline-block" />
        )}
      </div>
    </div>
  );
}

function buildTree(spans: OtelSpan[]): Array<{ span: OtelSpan; depth: number }> {
  const byId = new Map(spans.map((s) => [s.spanId, s]));
  const childrenOf = new Map<string | null, OtelSpan[]>();
  for (const s of spans) {
    const parent = s.parentSpanId ?? null;
    if (!childrenOf.has(parent)) childrenOf.set(parent, []);
    childrenOf.get(parent)!.push(s);
  }

  const result: Array<{ span: OtelSpan; depth: number }> = [];
  function walk(parentId: string | null, depth: number) {
    const children = childrenOf.get(parentId) ?? [];
    children.sort((a, b) => a.startTimeMs - b.startTimeMs);
    for (const child of children) {
      result.push({ span: child, depth });
      walk(child.spanId, depth + 1);
    }
  }
  walk(null, 0);
  return result;
}

export default function TranscreationOtelPanel({ spans, jobStartMs }: TranscreationOtelPanelProps) {
  if (spans.length === 0) {
    return (
      <div className="flex flex-col items-center justify-center py-16 text-muted-foreground">
        <Activity className="w-8 h-8 mb-3 opacity-40" />
        <p className="text-sm">No OTel spans yet.</p>
        <p className="text-xs mt-1">Spans will appear here as agents execute.</p>
      </div>
    );
  }

  const minTs = Math.min(...spans.map((s) => s.startTimeMs));
  const maxTs = Math.max(...spans.map((s) => s.endTimeMs ?? s.startTimeMs + (s.durationMs ?? 0)));
  const totalDuration = maxTs - minTs || 1;

  const tree = buildTree(spans);

  // Metrics
  const agentGroups = new Map<string, OtelSpan[]>();
  for (const s of spans) {
    if (!agentGroups.has(s.agentId)) agentGroups.set(s.agentId, []);
    agentGroups.get(s.agentId)!.push(s);
  }

  const totalTokens = spans.reduce((acc, s) => {
    const tokens = s.attributes?.["llm.token_count"];
    return acc + (typeof tokens === "number" ? tokens : 0);
  }, 0);

  const errorCount = spans.filter((s) => s.status === "error").length;
  const completedCount = spans.filter((s) => s.endTimeMs != null).length;

  return (
    <div className="flex flex-col gap-6">
      {/* Metrics row */}
      <div className="grid grid-cols-4 gap-3">
        <div className="rounded-lg border border-border bg-card p-3 text-center">
          <div className="text-xl font-bold font-mono text-foreground">{spans.length}</div>
          <div className="text-xs text-muted-foreground">Total Spans</div>
        </div>
        <div className="rounded-lg border border-border bg-card p-3 text-center">
          <div className="text-xl font-bold font-mono text-foreground">{formatMs(totalDuration)}</div>
          <div className="text-xs text-muted-foreground">Total Duration</div>
        </div>
        <div className="rounded-lg border border-border bg-card p-3 text-center">
          <div className="text-xl font-bold font-mono text-foreground">{totalTokens.toLocaleString()}</div>
          <div className="text-xs text-muted-foreground">LLM Tokens</div>
        </div>
        <div className={`rounded-lg border bg-card p-3 text-center ${errorCount > 0 ? "border-red-500/30" : "border-border"}`}>
          <div className={`text-xl font-bold font-mono ${errorCount > 0 ? "text-red-400" : "text-foreground"}`}>
            {errorCount}
          </div>
          <div className="text-xs text-muted-foreground">Errors</div>
        </div>
      </div>

      {/* Per-agent latency bars */}
      <div className="rounded-xl border border-border bg-card p-4">
        <h4 className="text-xs font-semibold text-muted-foreground uppercase tracking-wider mb-3">
          Agent Latency
        </h4>
        <div className="space-y-2">
          {Array.from(agentGroups.entries()).map(([agentId, agentSpans]) => {
            const colors = AGENT_COLORS[agentId] ?? { bar: "bg-muted", text: "text-muted-foreground" };
            const totalMs = agentSpans.reduce((acc, s) => acc + (s.durationMs ?? 0), 0);
            const pct = totalDuration > 0 ? (totalMs / totalDuration) * 100 : 0;
            return (
              <div key={agentId} className="space-y-1">
                <div className="flex justify-between text-xs">
                  <span className={colors.text}>{AGENT_LABELS[agentId] ?? agentId}</span>
                  <span className="font-mono text-muted-foreground">{formatMs(totalMs)}</span>
                </div>
                <div className="h-1.5 rounded-full bg-muted overflow-hidden">
                  <div
                    className={`h-full ${colors.bar} transition-all duration-500`}
                    style={{ width: `${pct}%` }}
                  />
                </div>
              </div>
            );
          })}
        </div>
      </div>

      {/* Trace waterfall */}
      <div className="rounded-xl border border-border bg-card p-4">
        <h4 className="text-xs font-semibold text-muted-foreground uppercase tracking-wider mb-3">
          Trace Waterfall
        </h4>
        {/* Timeline header */}
        <div className="flex items-center gap-2 mb-2 pb-2 border-b border-border/50">
          <div className="flex-shrink-0 w-[180px] text-xs text-muted-foreground">Operation</div>
          <div className="flex-1 flex justify-between text-xs text-muted-foreground font-mono">
            <span>0</span>
            <span>{formatMs(totalDuration / 2)}</span>
            <span>{formatMs(totalDuration)}</span>
          </div>
          <div className="flex-shrink-0 w-16 text-right text-xs text-muted-foreground">Duration</div>
          <div className="flex-shrink-0 w-12" />
        </div>
        <div className="space-y-0.5 max-h-80 overflow-y-auto scrollbar-thin">
          {tree.map(({ span, depth }) => (
            <SpanRow
              key={span.spanId}
              span={span}
              minTs={minTs}
              totalDuration={totalDuration}
              depth={depth}
            />
          ))}
        </div>
      </div>
    </div>
  );
}
