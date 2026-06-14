import { useMemo } from "react";
import type { StreamEvent } from "../../../shared/agentTypes";

interface SpanData {
  spanId: string;
  parentSpanId?: string;
  agentId: string;
  operationName: string;
  startTimeMs: number;
  endTimeMs?: number;
  durationMs?: number;
  status: "ok" | "error" | "unset";
  attributes?: Record<string, unknown>;
}

interface MetricData {
  agentId: string;
  tokenCount: number;
  latencyMs: number;
  spanCount: number;
  errorCount: number;
  errorRate?: string;
}

const AGENT_COLORS: Record<string, { bar: string; text: string; bg: string }> = {
  "planner-agent":    { bar: "bg-violet-400",  text: "text-violet-400",  bg: "bg-violet-500/10"  },
  "research-agent":   { bar: "bg-cyan-400",    text: "text-cyan-400",    bg: "bg-cyan-500/10"    },
  "writer-agent":     { bar: "bg-amber-400",   text: "text-amber-400",   bg: "bg-amber-500/10"   },
  "verifier-agent":   { bar: "bg-emerald-400", text: "text-emerald-400", bg: "bg-emerald-500/10" },
  "compliance-agent": { bar: "bg-red-400",     text: "text-red-400",     bg: "bg-red-500/10"     },
};

const AGENT_LABELS: Record<string, string> = {
  "planner-agent":    "Planner",
  "research-agent":   "Research",
  "writer-agent":     "Writer",
  "verifier-agent":   "Verifier",
  "compliance-agent": "Compliance",
};

function SpanRow({ span, minTime, totalDuration }: { span: SpanData; minTime: number; totalDuration: number }) {
  const colors = AGENT_COLORS[span.agentId] ?? AGENT_COLORS["planner-agent"];
  const left = totalDuration > 0 ? ((span.startTimeMs - minTime) / totalDuration) * 100 : 0;
  const width = totalDuration > 0 && span.durationMs ? (span.durationMs / totalDuration) * 100 : 2;
  const isError = span.status === "error";

  return (
    <div className="flex items-center gap-3 py-1.5 border-b border-border/20 hover:bg-accent/10 transition-colors">
      {/* Operation name */}
      <div className="w-52 shrink-0">
        <div className={`text-xs font-mono ${isError ? "text-red-400" : "text-foreground/80"} truncate`}>
          {span.operationName}
        </div>
        <div className={`text-xs ${colors.text} truncate`}>{AGENT_LABELS[span.agentId] ?? span.agentId}</div>
      </div>

      {/* Waterfall bar */}
      <div className="flex-1 relative h-5 bg-muted/20 rounded overflow-hidden">
        <div
          className={`absolute top-1 h-3 rounded ${isError ? "bg-red-400" : colors.bar} opacity-80`}
          style={{ left: `${Math.max(0, left)}%`, width: `${Math.max(0.5, width)}%` }}
        />
      </div>

      {/* Duration */}
      <div className="w-16 text-right shrink-0">
        {span.durationMs !== undefined ? (
          <span className={`text-xs font-mono ${isError ? "text-red-400" : "text-muted-foreground"}`}>
            {span.durationMs.toFixed(0)}ms
          </span>
        ) : (
          <span className="text-xs text-muted-foreground/40">…</span>
        )}
      </div>

      {/* Status */}
      <div className="w-12 shrink-0">
        <span className={`text-xs font-mono ${
          span.status === "ok" ? "text-emerald-400" :
          span.status === "error" ? "text-red-400" :
          "text-muted-foreground/50"
        }`}>
          {span.status}
        </span>
      </div>
    </div>
  );
}

function MetricsBar({ metrics }: { metrics: MetricData[] }) {
  const maxTokens = Math.max(...metrics.map(m => m.tokenCount), 1);
  const maxLatency = Math.max(...metrics.map(m => m.latencyMs), 1);

  return (
    <div className="grid grid-cols-3 gap-3">
      {metrics.map(m => {
        const colors = AGENT_COLORS[m.agentId] ?? AGENT_COLORS["planner-agent"];
        return (
          <div key={m.agentId} className={`rounded-lg border border-border/40 p-3 ${colors.bg}`}>
            <div className={`text-xs font-semibold ${colors.text} mb-2`}>{AGENT_LABELS[m.agentId] ?? m.agentId}</div>
            <div className="space-y-2">
              <div>
                <div className="flex justify-between text-xs text-muted-foreground mb-1">
                  <span>Tokens</span>
                  <span className="font-mono">{m.tokenCount}</span>
                </div>
                <div className="h-1 bg-muted/40 rounded-full overflow-hidden">
                  <div className={`h-full ${colors.bar} rounded-full`} style={{ width: `${(m.tokenCount / maxTokens) * 100}%` }} />
                </div>
              </div>
              <div>
                <div className="flex justify-between text-xs text-muted-foreground mb-1">
                  <span>Latency</span>
                  <span className="font-mono">{m.latencyMs}ms</span>
                </div>
                <div className="h-1 bg-muted/40 rounded-full overflow-hidden">
                  <div className={`h-full ${colors.bar} rounded-full opacity-70`} style={{ width: `${(m.latencyMs / maxLatency) * 100}%` }} />
                </div>
              </div>
              <div className="flex justify-between text-xs">
                <span className="text-muted-foreground">Spans</span>
                <span className="font-mono text-foreground/70">{m.spanCount}</span>
              </div>
              <div className="flex justify-between text-xs">
                <span className="text-muted-foreground">Error Rate</span>
                <span className={`font-mono ${Number(m.errorRate) > 0 ? "text-red-400" : "text-emerald-400"}`}>{m.errorRate}%</span>
              </div>
            </div>
          </div>
        );
      })}
    </div>
  );
}

interface LogEntry {
  level: string;
  message: string;
  agentId: string;
  timestamp: number;
  attributes?: Record<string, unknown>;
}

function LogsSection({ logs }: { logs: LogEntry[] }) {
  if (logs.length === 0) return null;
  return (
    <div>
      <h4 className="text-xs font-semibold text-muted-foreground uppercase tracking-wider mb-2">Structured Logs</h4>
      <div className="rounded-lg border border-border/40 bg-background/30 overflow-hidden">
        {logs.map((log, i) => {
          const colors = AGENT_COLORS[log.agentId] ?? AGENT_COLORS["planner-agent"];
          const levelColor = log.level === "error" ? "text-red-400" : log.level === "warn" ? "text-amber-400" : "text-emerald-400";
          const time = new Date(log.timestamp).toLocaleTimeString("en-US", { hour12: false, hour: "2-digit", minute: "2-digit", second: "2-digit" });
          return (
            <div key={i} className="flex items-start gap-2.5 px-3 py-1.5 border-b border-border/20 hover:bg-accent/10 transition-colors">
              <span className={`text-xs font-mono ${levelColor} w-10 shrink-0`}>{log.level}</span>
              <span className={`text-xs font-mono ${colors.text} w-16 shrink-0`}>{AGENT_LABELS[log.agentId] ?? log.agentId}</span>
              <span className="text-xs text-foreground/80 flex-1">{log.message}</span>
              <span className="text-xs font-mono text-muted-foreground/50 shrink-0">{time}</span>
            </div>
          );
        })}
      </div>
    </div>
  );
}

interface OtelPanelProps {
  events: StreamEvent[];
  runId: string | null;
}

export default function OtelPanel({ events, runId }: OtelPanelProps) {
  const { spans, metrics, traceId, logs } = useMemo(() => {
    const spanMap = new Map<string, SpanData>();
    const metricMap = new Map<string, MetricData>();
    let traceId = "";
    const logs: LogEntry[] = [];

    for (const e of events) {
      const p = e.payload as Record<string, unknown>;
      if (!traceId && p.traceId) traceId = String(p.traceId);

      if (e.eventType === "Log") {
        logs.push({
          level: String(p.level ?? "info"),
          message: String(p.message ?? ""),
          agentId: e.agentId ?? "",
          timestamp: e.timestamp,
          attributes: (p.attributes as Record<string, unknown>) ?? {},
        });
      }

      if (e.eventType === "SpanStart") {
        const spanId = String(p.spanId ?? "");
        spanMap.set(spanId, {
          spanId,
          parentSpanId: p.parentSpanId ? String(p.parentSpanId) : undefined,
          agentId: e.agentId ?? "",
          operationName: String(p.operationName ?? ""),
          startTimeMs: Number(p.startTimeMs ?? e.timestamp),
          status: "unset",
          attributes: (p.attributes as Record<string, unknown>) ?? {},
        });
      }

      if (e.eventType === "SpanEnd") {
        const spanId = String(p.spanId ?? "");
        const existing = spanMap.get(spanId);
        if (existing) {
          spanMap.set(spanId, {
            ...existing,
            endTimeMs: Number(p.endTimeMs ?? e.timestamp),
            durationMs: Number(p.durationMs ?? 0),
            status: (p.status as "ok" | "error") ?? "ok",
            attributes: { ...existing.attributes, ...(p.attributes as Record<string, unknown> ?? {}) },
          });
        }

        // Update metrics
        const agentId = e.agentId ?? "";
        const existing2 = metricMap.get(agentId) ?? { agentId, tokenCount: 0, latencyMs: 0, spanCount: 0, errorCount: 0 };
        const attrs = (p.attributes as Record<string, unknown>) ?? {};
        metricMap.set(agentId, {
          ...existing2,
          tokenCount: existing2.tokenCount + (Number(attrs.tokenCount ?? 0)),
          latencyMs: Math.max(existing2.latencyMs, Number(p.durationMs ?? 0)),
          spanCount: existing2.spanCount + 1,
          errorCount: existing2.errorCount + (p.status === "error" ? 1 : 0),
        });
      }
    }

    const spans = Array.from(spanMap.values()).sort((a, b) => a.startTimeMs - b.startTimeMs);
    const metrics = Array.from(metricMap.values()).map(m => ({
      ...m,
      errorRate: m.spanCount > 0 ? ((m.errorCount / m.spanCount) * 100).toFixed(1) : "0.0",
    }));
    return { spans, metrics, traceId, logs };
  }, [events]);

  const minTime = spans.length > 0 ? Math.min(...spans.map(s => s.startTimeMs)) : 0;
  const maxTime = spans.length > 0 ? Math.max(...spans.map(s => s.endTimeMs ?? s.startTimeMs + 100)) : 1;
  const totalDuration = maxTime - minTime || 1;

  return (
    <div className="rounded-xl border border-border/60 bg-card/40 flex flex-col h-[520px]">
      {/* Header */}
      <div className="flex items-center justify-between px-4 py-3 border-b border-border/40 shrink-0">
        <div className="flex items-center gap-2">
          <div className="w-2 h-2 rounded-full bg-emerald-400" />
          <h3 className="text-sm font-semibold">OTel Traces</h3>
          <span className="text-xs text-muted-foreground">{spans.length} spans</span>
        </div>
        {traceId && (
          <div className="flex items-center gap-1.5">
            <span className="text-xs text-muted-foreground">trace</span>
            <span className="text-xs font-mono text-emerald-400/80 bg-emerald-500/10 border border-emerald-500/20 px-2 py-0.5 rounded">
              {traceId.slice(0, 16)}…
            </span>
          </div>
        )}
      </div>

      <div className="flex-1 overflow-y-auto scrollbar-thin p-4 space-y-4">
        {spans.length === 0 ? (
          <div className="flex flex-col items-center justify-center h-full gap-3 text-muted-foreground">
            <div className="w-10 h-10 rounded-xl border border-border/40 flex items-center justify-center text-xl">📊</div>
            <p className="text-sm">No OTel spans yet</p>
            <p className="text-xs text-muted-foreground/60 text-center max-w-xs">
              Start a run to see distributed traces, span waterfall, and per-agent metrics
            </p>
          </div>
        ) : (
          <>
            {/* Metrics */}
            {metrics.length > 0 && (
              <div>
                <h4 className="text-xs font-semibold text-muted-foreground uppercase tracking-wider mb-2">Per-Agent Metrics</h4>
                <MetricsBar metrics={metrics} />
              </div>
            )}

            {/* Structured logs */}
            {logs.length > 0 && <LogsSection logs={logs} />}

            {/* Span waterfall */}
            <div>
              <h4 className="text-xs font-semibold text-muted-foreground uppercase tracking-wider mb-2">
                Span Waterfall — {totalDuration.toFixed(0)}ms total
              </h4>
              <div className="rounded-lg border border-border/40 bg-background/30 overflow-hidden">
                {/* Column headers */}
                <div className="flex items-center gap-3 px-3 py-1.5 border-b border-border/30 bg-muted/20">
                  <div className="w-52 shrink-0 text-xs text-muted-foreground font-medium">Operation</div>
                  <div className="flex-1 text-xs text-muted-foreground font-medium">Timeline</div>
                  <div className="w-16 text-right shrink-0 text-xs text-muted-foreground font-medium">Duration</div>
                  <div className="w-12 shrink-0 text-xs text-muted-foreground font-medium">Status</div>
                </div>
                <div className="px-3">
                  {spans.map(span => (
                    <SpanRow key={span.spanId} span={span} minTime={minTime} totalDuration={totalDuration} />
                  ))}
                </div>
              </div>
            </div>
          </>
        )}
      </div>
    </div>
  );
}
