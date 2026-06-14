import type { A2UISurface, A2UIComponent } from "../../../shared/agentTypes";

const AGENT_LABELS: Record<string, string> = {
  "planner-agent":    "Planner Agent",
  "research-agent":   "Research Agent",
  "writer-agent":     "Writer Agent",
  "verifier-agent":   "Verifier Agent",
  "compliance-agent": "Compliance Agent",
};

const AGENT_COLORS: Record<string, { border: string; header: string; dot: string }> = {
  "planner-agent":    { border: "border-violet-500/30",  header: "bg-violet-500/10",  dot: "bg-violet-400"  },
  "research-agent":   { border: "border-cyan-500/30",    header: "bg-cyan-500/10",    dot: "bg-cyan-400"    },
  "writer-agent":     { border: "border-amber-500/30",   header: "bg-amber-500/10",   dot: "bg-amber-400"   },
  "verifier-agent":   { border: "border-emerald-500/30", header: "bg-emerald-500/10", dot: "bg-emerald-400" },
  "compliance-agent": { border: "border-red-500/30",     header: "bg-red-500/10",     dot: "bg-red-400"     },
};

function A2UIComponentRenderer({ component }: { component: A2UIComponent }) {
  const { type, props } = component;

  switch (type) {
    case "Text": {
      const variant = props.variant as string;
      if (variant === "heading") return <h3 className="text-sm font-semibold text-foreground mb-1">{String(props.text ?? "")}</h3>;
      if (variant === "caption") return <p className="text-xs text-muted-foreground">{String(props.text ?? "")}</p>;
      return <p className="text-xs text-foreground/80">{String(props.text ?? "")}</p>;
    }

    case "Badge": {
      const color = props.color as string;
      const colorMap: Record<string, string> = {
        violet: "bg-violet-500/15 border-violet-500/30 text-violet-300",
        cyan:   "bg-cyan-500/15 border-cyan-500/30 text-cyan-300",
        amber:  "bg-amber-500/15 border-amber-500/30 text-amber-300",
        green:  "bg-emerald-500/15 border-emerald-500/30 text-emerald-300",
        red:    "bg-red-500/15 border-red-500/30 text-red-300",
      };
      return (
        <span className={`inline-flex items-center px-2 py-0.5 rounded-full text-xs font-medium border ${colorMap[color] ?? colorMap.violet}`}>
          {String(props.text ?? "")}
        </span>
      );
    }

    case "ProgressBar": {
      const value = Number(props.value ?? 0);
      const max = Number(props.max ?? 100);
      const pct = Math.min(100, Math.round((value / max) * 100));
      return (
        <div className="w-full">
          <div className="flex justify-between text-xs text-muted-foreground mb-1">
            <span>Progress</span>
            <span>{pct}%</span>
          </div>
          <div className="h-1.5 bg-muted/50 rounded-full overflow-hidden">
            <div
              className="h-full bg-cyan-400 rounded-full transition-all duration-500"
              style={{ width: `${pct}%` }}
            />
          </div>
        </div>
      );
    }

    case "List": {
      const items = Array.isArray(props.items) ? (props.items as string[]) : [];
      if (items.length === 0) return <div className="text-xs text-muted-foreground/50 italic">No items yet…</div>;
      return (
        <ul className="space-y-1">
          {items.map((item, i) => (
            <li key={i} className="flex items-start gap-1.5 text-xs text-foreground/80">
              <span className="text-primary mt-0.5">•</span>
              <span>{item}</span>
            </li>
          ))}
        </ul>
      );
    }

    case "TextArea": {
      const value = String(props.value ?? "");
      return (
        <div className="bg-background/50 border border-border/40 rounded-md p-2 min-h-[80px] max-h-[160px] overflow-y-auto scrollbar-thin">
          {value ? (
            <pre className="text-xs text-foreground/80 font-mono whitespace-pre-wrap leading-relaxed">{value}</pre>
          ) : (
            <p className="text-xs text-muted-foreground/50 italic">{String(props.placeholder ?? "")}</p>
          )}
        </div>
      );
    }

    default:
      return (
        <div className="text-xs text-muted-foreground/50 font-mono border border-dashed border-border/30 rounded px-2 py-1">
          [{type}] {JSON.stringify(props).slice(0, 60)}
        </div>
      );
  }
}

function SurfaceCard({ surface }: { surface: A2UISurface }) {
  const colors = AGENT_COLORS[surface.agentId] ?? AGENT_COLORS["planner-agent"];
  const label = AGENT_LABELS[surface.agentId] ?? surface.agentId;

  return (
    <div className={`rounded-xl border ${colors.border} bg-card/60 overflow-hidden`}>
      {/* Surface header */}
      <div className={`flex items-center justify-between px-3 py-2 ${colors.header} border-b ${colors.border}`}>
        <div className="flex items-center gap-2">
          <div className={`w-1.5 h-1.5 rounded-full ${colors.dot}`} />
          <span className="text-xs font-semibold text-foreground">{label}</span>
          <span className="text-xs text-muted-foreground font-mono">{surface.surfaceId}</span>
        </div>
        <div className="flex items-center gap-1">
          <span className="text-xs bg-amber-500/10 border border-amber-500/25 text-amber-300 px-1.5 py-0 rounded font-mono">A2UI</span>
          <span className="text-xs text-muted-foreground">{surface.components.length} components</span>
        </div>
      </div>

      {/* Components */}
      <div className="p-3 space-y-2.5">
        {surface.components.length === 0 ? (
          <p className="text-xs text-muted-foreground/50 italic">Awaiting components…</p>
        ) : (
          surface.components.map(c => (
            <div key={c.id}>
              <A2UIComponentRenderer component={c} />
            </div>
          ))
        )}
      </div>

      {/* Data model preview */}
      {Object.keys(surface.dataModel).length > 0 && (
        <div className="border-t border-border/30 px-3 py-2">
          <p className="text-xs text-muted-foreground mb-1 font-mono">dataModel</p>
          <pre className="text-xs font-mono text-muted-foreground/70 overflow-x-auto scrollbar-thin max-h-24">
            {JSON.stringify(surface.dataModel, null, 2)}
          </pre>
        </div>
      )}
    </div>
  );
}

interface A2UISurfacePanelProps {
  surfaces: Record<string, A2UISurface>;
}

export default function A2UISurfacePanel({ surfaces }: A2UISurfacePanelProps) {
  const surfaceList = Object.values(surfaces);

  return (
    <div className="rounded-xl border border-border/60 bg-card/40 flex flex-col h-[520px]">
      <div className="flex items-center justify-between px-4 py-3 border-b border-border/40 shrink-0">
        <div className="flex items-center gap-2">
          <div className="w-2 h-2 rounded-full bg-amber-400" />
          <h3 className="text-sm font-semibold">A2UI Surfaces</h3>
          <span className="text-xs text-muted-foreground">{surfaceList.length} active</span>
        </div>
        <div className="flex items-center gap-1.5">
          <span className="text-xs text-muted-foreground">createSurface · updateComponents · updateDataModel · deleteSurface</span>
        </div>
      </div>

      <div className="flex-1 overflow-y-auto scrollbar-thin p-4">
        {surfaceList.length === 0 ? (
          <div className="flex flex-col items-center justify-center h-full gap-3 text-muted-foreground">
            <div className="w-10 h-10 rounded-xl border border-border/40 flex items-center justify-center text-xl">🖥️</div>
            <p className="text-sm">No A2UI surfaces active</p>
            <p className="text-xs text-muted-foreground/60 text-center max-w-xs">
              When agents emit <code className="font-mono">createSurface</code> messages, dynamic UI widgets will appear here
            </p>
          </div>
        ) : (
          <div className="grid grid-cols-1 gap-4 lg:grid-cols-2 xl:grid-cols-3">
            {surfaceList.map(s => <SurfaceCard key={s.surfaceId} surface={s} />)}
          </div>
        )}
      </div>
    </div>
  );
}
