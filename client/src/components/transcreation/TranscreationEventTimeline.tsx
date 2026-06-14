import { useState, useRef, useEffect } from "react";
import { ChevronDown, ChevronRight } from "lucide-react";
import { Badge } from "@/components/ui/badge";

export interface TimelineEvent {
  id: string;
  type: string;
  protocol: "A2A" | "AG-UI" | "A2UI" | "OTel" | "MCP";
  agentId?: string | null;
  timestamp: number;
  payload?: unknown;
}

interface TranscreationEventTimelineProps {
  events: TimelineEvent[];
  autoScroll?: boolean;
}

const PROTOCOL_CONFIG = {
  "A2A":   { color: "text-violet-400", bg: "bg-violet-500/10", border: "border-violet-500/30", dot: "bg-violet-400" },
  "AG-UI": { color: "text-sky-400",    bg: "bg-sky-500/10",    border: "border-sky-500/30",    dot: "bg-sky-400" },
  "A2UI":  { color: "text-amber-400",  bg: "bg-amber-500/10",  border: "border-amber-500/30",  dot: "bg-amber-400" },
  "OTel":  { color: "text-emerald-400",bg: "bg-emerald-500/10",border: "border-emerald-500/30",dot: "bg-emerald-400" },
  "MCP":   { color: "text-pink-400",   bg: "bg-pink-500/10",   border: "border-pink-500/30",   dot: "bg-pink-400" },
} as const;

const AGENT_LABELS: Record<string, string> = {
  "orchestrator":    "Orchestrator",
  "layout-agent":    "Layout",
  "context-agent":   "Context",
  "translation-agent": "Translate",
  "wordsmith-agent": "Wordsmith",
  "qa-agent":        "QA",
  "renderer-agent":  "Render",
};

function formatTime(ts: number): string {
  const d = new Date(ts);
  return `${d.getHours().toString().padStart(2, "0")}:${d.getMinutes().toString().padStart(2, "0")}:${d.getSeconds().toString().padStart(2, "0")}.${d.getMilliseconds().toString().padStart(3, "0")}`;
}

function JsonInspector({ data }: { data: unknown }) {
  const [open, setOpen] = useState(false);
  const json = JSON.stringify(data, null, 2);
  const lines = json.split("\n").length;

  return (
    <div className="mt-1.5">
      <button
        onClick={(e) => { e.stopPropagation(); setOpen(!open); }}
        className="flex items-center gap-1 text-xs text-muted-foreground hover:text-foreground transition-colors"
      >
        {open ? <ChevronDown className="w-3 h-3" /> : <ChevronRight className="w-3 h-3" />}
        <span>Payload ({lines} lines)</span>
      </button>
      {open && (
        <pre className="mt-1.5 text-xs font-mono bg-background/60 border border-border/50 rounded p-2 overflow-x-auto scrollbar-thin text-foreground/70 max-h-48">
          {json}
        </pre>
      )}
    </div>
  );
}

function EventRow({ event, index }: { event: TimelineEvent; index: number }) {
  const cfg = PROTOCOL_CONFIG[event.protocol];

  return (
    <div
      className="flex gap-3 animate-fade-in-up group"
      style={{ animationDelay: `${Math.min(index * 20, 200)}ms`, animationFillMode: "both" }}
    >
      {/* Timeline spine */}
      <div className="flex flex-col items-center flex-shrink-0">
        <div className={`w-2 h-2 rounded-full mt-1.5 flex-shrink-0 ${cfg.dot}`} />
        <div className="w-px flex-1 bg-border/40 mt-1" />
      </div>

      {/* Content */}
      <div className={`flex-1 rounded-lg border px-3 py-2 mb-1.5 ${cfg.border} ${cfg.bg} transition-all`}>
        <div className="flex items-center gap-2 flex-wrap">
          <Badge variant="outline" className={`text-[10px] px-1.5 py-0 h-4 border ${cfg.border} ${cfg.color}`}>
            {event.protocol}
          </Badge>
          <span className="text-xs font-medium text-foreground">{event.type}</span>
          {event.agentId && (
            <span className="text-xs text-muted-foreground">
              · {AGENT_LABELS[event.agentId] ?? event.agentId}
            </span>
          )}
          <span className="text-xs font-mono text-muted-foreground ml-auto">
            {formatTime(event.timestamp)}
          </span>
        </div>
        {event.payload != null && <JsonInspector data={event.payload} />}
      </div>
    </div>
  );
}

export default function TranscreationEventTimeline({
  events,
  autoScroll = true,
}: TranscreationEventTimelineProps) {
  const bottomRef = useRef<HTMLDivElement>(null);
  const [protocolFilter, setProtocolFilter] = useState<string>("all");

  useEffect(() => {
    if (autoScroll && bottomRef.current) {
      bottomRef.current.scrollIntoView({ behavior: "smooth" });
    }
  }, [events.length, autoScroll]);

  const filtered = protocolFilter === "all"
    ? events
    : events.filter((e) => e.protocol === protocolFilter);

  const counts = (["A2A", "AG-UI", "A2UI", "OTel", "MCP"] as const).reduce(
    (acc, p) => ({ ...acc, [p]: events.filter((e) => e.protocol === p).length }),
    {} as Record<string, number>
  );

  return (
    <div className="flex flex-col gap-3 h-full">
      {/* Protocol filter tabs */}
      <div className="flex gap-1.5 flex-wrap">
        <button
          onClick={() => setProtocolFilter("all")}
          className={`px-2.5 py-1 text-xs rounded-md border transition-all ${
            protocolFilter === "all"
              ? "border-primary/50 bg-primary/10 text-primary"
              : "border-border text-muted-foreground hover:text-foreground"
          }`}
        >
          All ({events.length})
        </button>
        {(["A2A", "AG-UI", "A2UI", "OTel", "MCP"] as const).map((p) => {
          const cfg = PROTOCOL_CONFIG[p];
          const active = protocolFilter === p;
          return (
            <button
              key={p}
              onClick={() => setProtocolFilter(active ? "all" : p)}
              className={`px-2.5 py-1 text-xs rounded-md border transition-all ${
                active
                  ? `${cfg.border} ${cfg.bg} ${cfg.color}`
                  : "border-border text-muted-foreground hover:text-foreground"
              }`}
            >
              {p} ({counts[p] ?? 0})
            </button>
          );
        })}
      </div>

      {/* Event list */}
      <div className="flex-1 overflow-y-auto scrollbar-thin pr-1">
        {filtered.length === 0 ? (
          <div className="flex flex-col items-center justify-center py-12 text-muted-foreground">
            <div className="text-sm">No events yet</div>
            <div className="text-xs mt-1">Events will appear here as the job runs</div>
          </div>
        ) : (
          <div className="flex flex-col">
            {filtered.map((event, i) => (
              <EventRow key={event.id} event={event} index={i} />
            ))}
            <div ref={bottomRef} />
          </div>
        )}
      </div>
    </div>
  );
}
