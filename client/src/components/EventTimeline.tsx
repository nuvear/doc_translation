import { useRef, useEffect, useState, useCallback } from "react";
import type { StreamEvent, Protocol } from "../../../shared/agentTypes";

const PROTOCOL_STYLE: Record<Protocol, { bg: string; border: string; text: string; dot: string; label: string }> = {
  "A2A":   { bg: "bg-violet-500/10",  border: "border-violet-500/25", text: "text-violet-300",  dot: "bg-violet-400",  label: "A2A" },
  "AG-UI": { bg: "bg-cyan-500/10",    border: "border-cyan-500/25",   text: "text-cyan-300",    dot: "bg-cyan-400",    label: "AG-UI" },
  "A2UI":  { bg: "bg-amber-500/10",   border: "border-amber-500/25",  text: "text-amber-300",   dot: "bg-amber-400",   label: "A2UI" },
  "OTel":  { bg: "bg-emerald-500/10", border: "border-emerald-500/25",text: "text-emerald-300", dot: "bg-emerald-400", label: "OTel" },
};

const AGENT_COLORS: Record<string, string> = {
  "planner-agent":    "text-violet-400",
  "research-agent":   "text-cyan-400",
  "writer-agent":     "text-amber-400",
  "verifier-agent":   "text-emerald-400",
  "compliance-agent": "text-red-400",
};

interface JsonInspectorProps {
  payload: Record<string, unknown>;
  isOpen: boolean;
  onToggle: () => void;
}

function JsonInspector({ payload, isOpen, onToggle }: JsonInspectorProps) {
  return (
    <div className="mt-1">
      <button
        onClick={onToggle}
        className="flex items-center gap-1 text-xs text-muted-foreground hover:text-foreground transition-colors"
      >
        <svg
          className={`w-3 h-3 transition-transform duration-150 ${isOpen ? "rotate-90" : ""}`}
          viewBox="0 0 12 12" fill="none"
        >
          <path d="M4 2l4 4-4 4" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" />
        </svg>
        <span>JSON payload</span>
      </button>
      {isOpen && (
        <pre className="mt-1.5 p-2 bg-background/60 border border-border/40 rounded-md text-xs font-mono text-muted-foreground overflow-x-auto scrollbar-thin max-h-48">
          {JSON.stringify(payload, null, 2)}
        </pre>
      )}
    </div>
  );
}

interface EventRowProps {
  event: StreamEvent;
  index: number;
}

function EventRow({ event, index }: EventRowProps) {
  const [open, setOpen] = useState(false);
  const style = PROTOCOL_STYLE[event.protocol] ?? PROTOCOL_STYLE["A2A"];
  const agentColor = event.agentId ? AGENT_COLORS[event.agentId] ?? "text-muted-foreground" : "text-muted-foreground";
  const time = new Date(event.timestamp).toLocaleTimeString("en-US", { hour12: false, hour: "2-digit", minute: "2-digit", second: "2-digit" });
  const ms = event.timestamp % 1000;

  return (
    <div className={`animate-slide-in-right px-3 py-2 border-b border-border/20 hover:bg-accent/20 transition-colors duration-100 ${index % 2 === 0 ? "" : "bg-muted/10"}`}>
      <div className="flex items-start gap-2.5">
        {/* Protocol dot */}
        <div className="flex items-center gap-1.5 shrink-0 mt-0.5 w-[4.5rem]">
          <div className={`w-1.5 h-1.5 rounded-full shrink-0 ${style.dot}`} />
          <span className={`text-xs font-semibold font-mono border rounded px-1 py-0 ${style.bg} ${style.border} ${style.text}`}>
            {style.label}
          </span>
        </div>

        {/* Event type */}
        <div className="flex-1 min-w-0">
          <div className="flex items-center gap-2 flex-wrap">
            <span className="text-xs font-mono font-medium text-foreground">{event.eventType}</span>
            {event.agentId && (
              <span className={`text-xs font-mono ${agentColor}`}>{event.agentId}</span>
            )}
          </div>

          {/* Key payload fields */}
          <div className="flex items-center gap-2 mt-0.5 flex-wrap">
            {event.payload.status != null && (
              <span className="text-xs text-muted-foreground">
                status: <span className="text-foreground/70 font-mono">{String(event.payload.status)}</span>
              </span>
            )}
            {event.payload.currentStep != null && (
              <span className="text-xs text-muted-foreground truncate max-w-xs">
                step: <span className="text-foreground/70">{String(event.payload.currentStep)}</span>
              </span>
            )}
            {event.payload.stepName != null && (
              <span className="text-xs text-muted-foreground">
                <span className="text-foreground/70 font-mono">{String(event.payload.stepName)}</span>
              </span>
            )}
            {event.payload.operationName != null && (
              <span className="text-xs text-muted-foreground font-mono">
                <span className="text-foreground/70">{String(event.payload.operationName)}</span>
              </span>
            )}
            {typeof event.payload.durationMs === "number" && (
              <span className="text-xs text-emerald-400 font-mono">{(event.payload.durationMs as number).toFixed(0)}ms</span>
            )}
            {typeof event.payload.delta === "string" && (event.payload.delta as string).length > 0 && (
              <span className="text-xs text-muted-foreground italic truncate max-w-[200px]">
                &ldquo;{(event.payload.delta as string).slice(0, 60)}{(event.payload.delta as string).length > 60 ? "…" : ""}&rdquo;
              </span>
            )}
          </div>

          <JsonInspector payload={event.payload} isOpen={open} onToggle={() => setOpen(o => !o)} />
        </div>

        {/* Timestamp */}
        <div className="shrink-0 text-right">
          <span className="text-xs font-mono text-muted-foreground/60">{time}</span>
          <div className="text-xs font-mono text-muted-foreground/40">.{String(ms).padStart(3, "0")}</div>
        </div>
      </div>
    </div>
  );
}

const PROTOCOL_FILTERS: (Protocol | "ALL")[] = ["ALL", "A2A", "AG-UI", "A2UI", "OTel"];

interface EventTimelineProps {
  events: StreamEvent[];
  activeProtocol: string | null;
}

export default function EventTimeline({ events, activeProtocol }: EventTimelineProps) {
  const [filter, setFilter] = useState<Protocol | "ALL">("ALL");
  const [autoScroll, setAutoScroll] = useState(true);
  const bottomRef = useRef<HTMLDivElement>(null);
  const containerRef = useRef<HTMLDivElement>(null);

  const filtered = filter === "ALL" ? events : events.filter(e => e.protocol === filter);

  useEffect(() => {
    if (autoScroll && bottomRef.current) {
      bottomRef.current.scrollIntoView({ behavior: "smooth" });
    }
  }, [filtered.length, autoScroll]);

  const handleScroll = useCallback(() => {
    const el = containerRef.current;
    if (!el) return;
    const atBottom = el.scrollHeight - el.scrollTop - el.clientHeight < 60;
    setAutoScroll(atBottom);
  }, []);

  return (
    <div className="rounded-xl border border-border/60 bg-card/40 flex flex-col h-[520px]">
      {/* Header */}
      <div className="flex items-center justify-between px-4 py-3 border-b border-border/40 shrink-0">
        <div className="flex items-center gap-2">
          <div className="w-2 h-2 rounded-full bg-cyan-400" />
          <h3 className="text-sm font-semibold">Event Timeline</h3>
          <span className="text-xs text-muted-foreground">{filtered.length} events</span>
        </div>

        <div className="flex items-center gap-2">
          {/* Auto-scroll indicator */}
          <button
            onClick={() => setAutoScroll(a => !a)}
            className={`text-xs px-2 py-0.5 rounded border transition-colors ${
              autoScroll ? "bg-primary/10 border-primary/25 text-primary" : "border-border/40 text-muted-foreground"
            }`}
          >
            {autoScroll ? "↓ live" : "paused"}
          </button>

          {/* Protocol filter */}
          <div className="flex items-center gap-0.5">
            {PROTOCOL_FILTERS.map(p => {
              const style = p !== "ALL" ? PROTOCOL_STYLE[p] : null;
              const isActive = filter === p;
              const isCurrentlyActive = p !== "ALL" && activeProtocol === p;
              return (
                <button
                  key={p}
                  onClick={() => setFilter(p)}
                  className={`text-xs px-2 py-0.5 rounded border transition-all duration-150 ${
                    isActive
                      ? style ? `${style.bg} ${style.border} ${style.text}` : "bg-primary/10 border-primary/25 text-primary"
                      : "border-transparent text-muted-foreground hover:text-foreground"
                  } ${isCurrentlyActive && !isActive ? "ring-1 ring-offset-0" : ""}`}

                >
                  {p}
                </button>
              );
            })}
          </div>
        </div>
      </div>

      {/* Event list */}
      <div
        ref={containerRef}
        onScroll={handleScroll}
        className="flex-1 overflow-y-auto scrollbar-thin"
      >
        {filtered.length === 0 ? (
          <div className="flex flex-col items-center justify-center h-full gap-3 text-muted-foreground">
            <div className="w-10 h-10 rounded-xl border border-border/40 flex items-center justify-center text-xl">⚡</div>
            <p className="text-sm">No events yet — start a run to see the live stream</p>
          </div>
        ) : (
          filtered.map((event, i) => (
            <EventRow key={`${event.runId}-${event.timestamp}-${i}`} event={event} index={i} />
          ))
        )}
        <div ref={bottomRef} />
      </div>
    </div>
  );
}
