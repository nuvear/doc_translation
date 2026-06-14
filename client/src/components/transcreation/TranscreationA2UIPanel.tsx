import { useState } from "react";
import { Layers, BarChart2, FileText, CheckCircle, AlertTriangle, GitBranch } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Progress } from "@/components/ui/progress";

export interface A2UISurface {
  surfaceId: string;
  title: string;
  agentId: string;
  components: A2UIComponent[];
  dataModel?: Record<string, unknown>;
}

export interface A2UIComponent {
  id: string;
  type: "stat" | "progress" | "list" | "badge_row" | "text" | "table" | "alert";
  props: Record<string, unknown>;
}

interface TranscreationA2UIPanelProps {
  surfaces: A2UISurface[];
}

const AGENT_COLORS: Record<string, string> = {
  "orchestrator":      "text-violet-400",
  "layout-agent":      "text-sky-400",
  "context-agent":     "text-amber-400",
  "translation-agent": "text-emerald-400",
  "wordsmith-agent":   "text-purple-400",
  "qa-agent":          "text-pink-400",
  "renderer-agent":    "text-orange-400",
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

function renderComponent(comp: A2UIComponent) {
  const p = comp.props;
  switch (comp.type) {
    case "stat":
      return (
        <div key={comp.id} className="rounded-lg border border-border bg-muted/20 p-3 text-center">
              <div className="text-2xl font-bold font-mono text-foreground">{String(p["value"] ?? "—")}</div>
          <div className="text-xs text-muted-foreground mt-0.5">{String(p["label"] ?? "")}</div>
          {p["unit"] != null && <div className="text-xs text-muted-foreground">{String(p["unit"])}</div>}
        </div>
      );
    case "progress":
      return (
        <div key={comp.id} className="space-y-1.5">
          <div className="flex justify-between text-xs">
            <span className="text-muted-foreground">{String(p["label"] ?? "")}</span>
            <span className="font-mono text-foreground">{String(p["value"] ?? 0)}%</span>
          </div>
          <Progress value={Number(p["value"] ?? 0)} className="h-1.5" />
        </div>
      );
    case "list":
      return (
        <div key={comp.id}>
          {p["title"] != null && <div className="text-xs text-muted-foreground mb-1.5">{String(p["title"])}</div>}
          <ul className="space-y-1">
            {((p["items"] as string[]) ?? []).map((item, i) => (
              <li key={i} className="flex items-start gap-1.5 text-xs text-foreground/80">
                <span className="text-muted-foreground mt-0.5">·</span>
                {item}
              </li>
            ))}
          </ul>
        </div>
      );
    case "badge_row":
      return (
        <div key={comp.id} className="flex flex-wrap gap-1.5">
          {(p.badges as Array<{ label: string; color?: string }> ?? []).map((b, i) => (
            <Badge key={i} variant="outline" className={`text-xs ${b.color ?? ""}`}>
              {b.label}
            </Badge>
          ))}
        </div>
      );
    case "text":
      return (
        <p key={comp.id} className="text-sm text-foreground/80 leading-relaxed">
          {String(p.content ?? "")}
        </p>
      );
    case "alert":
      return (
        <div
          key={comp.id}
            className={`flex items-start gap-2 rounded-lg border p-3 text-sm ${
            p["variant"] === "error" ? "border-red-500/30 bg-red-500/10 text-red-300" :
            p["variant"] === "warning" ? "border-amber-500/30 bg-amber-500/10 text-amber-300" :
            "border-sky-500/30 bg-sky-500/10 text-sky-300"
          }`}
        >
          {p["variant"] === "error" ? <AlertTriangle className="w-4 h-4 flex-shrink-0 mt-0.5" /> :
           p["variant"] === "warning" ? <AlertTriangle className="w-4 h-4 flex-shrink-0 mt-0.5" /> :
           <CheckCircle className="w-4 h-4 flex-shrink-0 mt-0.5" />}
          <span>{String(p["message"] ?? "")}</span>
        </div>
      );
    default:
      return null;
  }
}

function SurfaceCard({ surface }: { surface: A2UISurface }) {
  const [collapsed, setCollapsed] = useState(false);
  const agentColor = AGENT_COLORS[surface.agentId] ?? "text-muted-foreground";
  const agentLabel = AGENT_LABELS[surface.agentId] ?? surface.agentId;

  return (
    <div className="rounded-xl border border-border bg-card overflow-hidden">
      <button
        className="w-full flex items-center gap-3 px-4 py-3 hover:bg-muted/20 transition-colors text-left"
        onClick={() => setCollapsed(!collapsed)}
      >
        <Layers className={`w-4 h-4 ${agentColor}`} />
        <span className="text-sm font-medium text-foreground flex-1">{surface.title}</span>
        <Badge variant="outline" className={`text-xs ${agentColor}`}>{agentLabel}</Badge>
        <span className="text-muted-foreground text-xs">{collapsed ? "▸" : "▾"}</span>
      </button>
      {!collapsed && (
        <div className="px-4 pb-4 space-y-3 border-t border-border/50 pt-3">
          {surface.components.length === 0 ? (
            <p className="text-xs text-muted-foreground">No components yet.</p>
          ) : (
            surface.components.map((c) => renderComponent(c))
          )}
        </div>
      )}
    </div>
  );
}

export default function TranscreationA2UIPanel({ surfaces }: TranscreationA2UIPanelProps) {
  if (surfaces.length === 0) {
    return (
      <div className="flex flex-col items-center justify-center py-16 text-muted-foreground">
        <Layers className="w-8 h-8 mb-3 opacity-40" />
        <p className="text-sm">No A2UI surfaces yet.</p>
        <p className="text-xs mt-1">Agents will push declarative surfaces here as they run.</p>
      </div>
    );
  }

  return (
    <div className="flex flex-col gap-3">
      {surfaces.map((s) => (
        <SurfaceCard key={s.surfaceId} surface={s} />
      ))}
    </div>
  );
}
