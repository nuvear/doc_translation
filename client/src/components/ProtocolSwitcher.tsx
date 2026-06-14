import type { Protocol } from "../../../shared/agentTypes";

const PROTOCOLS: { id: Protocol; label: string; color: string; activeClass: string; dotClass: string }[] = [
  { id: "A2A",   label: "A2A",   color: "#8b5cf6", activeClass: "bg-violet-500/15 border-violet-500/35 text-violet-300", dotClass: "bg-violet-400" },
  { id: "AG-UI", label: "AG-UI", color: "#06b6d4", activeClass: "bg-cyan-500/15 border-cyan-500/35 text-cyan-300",       dotClass: "bg-cyan-400" },
  { id: "A2UI",  label: "A2UI",  color: "#f59e0b", activeClass: "bg-amber-500/15 border-amber-500/35 text-amber-300",    dotClass: "bg-amber-400" },
  { id: "OTel",  label: "OTel",  color: "#10b981", activeClass: "bg-emerald-500/15 border-emerald-500/35 text-emerald-300", dotClass: "bg-emerald-400" },
];

interface ProtocolSwitcherProps {
  activeProtocol: string | null;
}

export default function ProtocolSwitcher({ activeProtocol }: ProtocolSwitcherProps) {
  return (
    <div className="flex items-center gap-1">
      {PROTOCOLS.map(p => {
        const isActive = activeProtocol === p.id;
        return (
          <div
            key={p.id}
            className={`flex items-center gap-1 px-2 py-1 rounded-md border text-xs font-mono font-medium transition-all duration-200 ${
              isActive
                ? `${p.activeClass} shadow-sm`
                : "border-transparent text-muted-foreground/50"
            }`}
          >
            <div className={`w-1.5 h-1.5 rounded-full transition-all duration-200 ${
              isActive ? `${p.dotClass} animate-status-pulse` : "bg-muted-foreground/20"
            }`} />
            {p.label}
          </div>
        );
      })}
    </div>
  );
}
