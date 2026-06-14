import { useState, useEffect, useRef } from "react";
import { useParams, useLocation } from "wouter";
import { trpc } from "@/lib/trpc";
import { useJobStream } from "@/hooks/useJobStream";
import { useJobState } from "@/hooks/useJobState";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { toast } from "sonner";
import {
  Cpu, Layers, Eye, Globe, Sparkles, Activity, Download,
  Zap, X, ChevronRight, AlertTriangle, CheckCircle2,
  Clock, Wifi, WifiOff, FileText, BarChart3, ShieldAlert
} from "lucide-react";
import type { TranscreationAgentId } from "../../../../shared/transcreationTypes";
import TranscreationEventTimeline from "@/components/transcreation/TranscreationEventTimeline";
import TranscreationA2UIPanel from "@/components/transcreation/TranscreationA2UIPanel";
import JobProgressPanel from "@/components/transcreation/JobProgressPanel";
import { RecoveryBanner, RecoveryHistoryPanel } from "@/components/transcreation/RecoveryBanner";
import type { TimelineEvent } from "@/components/transcreation/TranscreationEventTimeline";
import type { A2UISurface as A2UISurfaceType } from "@/components/transcreation/TranscreationA2UIPanel";

const AGENT_META: Record<TranscreationAgentId, { label: string; icon: React.ElementType; color: string; ringColor: string }> = {
  "orchestrator": { label: "Orchestrator", icon: Cpu, color: "text-violet-400", ringColor: "ring-violet-500" },
  "layout-agent": { label: "Layout", icon: Layers, color: "text-cyan-400", ringColor: "ring-cyan-500" },
  "context-agent": { label: "Context", icon: Eye, color: "text-amber-400", ringColor: "ring-amber-500" },
  "translation-agent": { label: "Translate", icon: Globe, color: "text-emerald-400", ringColor: "ring-emerald-500" },
  "wordsmith-agent": { label: "Wordsmith", icon: Sparkles, color: "text-rose-400", ringColor: "ring-rose-500" },
  "qa-agent": { label: "QA", icon: Activity, color: "text-blue-400", ringColor: "ring-blue-500" },
  "renderer-agent": { label: "Render", icon: Download, color: "text-indigo-400", ringColor: "ring-indigo-500" },
};

const PROTOCOL_COLORS: Record<string, string> = {
  "A2A": "bg-violet-500/20 text-violet-300 border-violet-500/30",
  "AG-UI": "bg-cyan-500/20 text-cyan-300 border-cyan-500/30",
  "A2UI": "bg-amber-500/20 text-amber-300 border-amber-500/30",
  "OTel": "bg-emerald-500/20 text-emerald-300 border-emerald-500/30",
  "MCP": "bg-rose-500/20 text-rose-300 border-rose-500/30",
};

const STATUS_LABELS: Record<string, string> = {
  "UPLOADED": "Uploaded",
  "CLASSIFYING": "Classifying",
  "EXTRACTING": "Extracting Layout",
  "ANALYZING": "Analyzing Context",
  "TRANSLATING": "Translating",
  "WORDSMITH": "Wordsmithing",
  "LAYOUT_FITTING": "Fitting Layout",
  "QA": "Quality Assurance",
  "RENDERING": "Rendering",
  "COMPLETED": "Completed",
  "FAILED": "Failed",
  "CANCELLED": "Cancelled",
  "AWAITING_HUMAN": "Awaiting Approval",
  "idle": "Initialising",
};

interface AgentCardProps {
  agentId: TranscreationAgentId;
  state: ReturnType<typeof useJobState>["state"]["agents"][TranscreationAgentId];
  banner?: { action: string; attempt: number; reason: string };
  isStalled: boolean;
}

function AgentCard({ agentId, state, banner, isStalled }: AgentCardProps) {
  const meta = AGENT_META[agentId];
  const Icon = meta.icon;
  const isWorking = state.status === "working";
  const isCompleted = state.status === "completed";
  const isFailed = state.status === "failed";

  return (
    <div className={`relative rounded-xl border p-4 transition-all duration-300 ${
      isStalled ? "border-amber-500/40 bg-amber-500/5" :
      isWorking ? `border-white/20 bg-white/5 ${meta.ringColor} ring-1` :
      isCompleted ? "border-white/10 bg-white/3" :
      isFailed ? "border-red-500/30 bg-red-500/5" :
      "border-white/5 bg-white/2"
    }`}>
      {/* Heartbeat dot */}
      <div className="absolute top-3 right-3">
        {isStalled ? (
          <AlertTriangle className="w-3 h-3 text-amber-400 animate-pulse" />
        ) : isWorking ? (
          <span className="relative flex h-2 w-2">
            <span className={`animate-ping absolute inline-flex h-full w-full rounded-full opacity-75 ${meta.color.replace("text-", "bg-")}`} />
            <span className={`relative inline-flex rounded-full h-2 w-2 ${meta.color.replace("text-", "bg-")}`} />
          </span>
        ) : isCompleted ? (
          <CheckCircle2 className="w-3 h-3 text-emerald-400" />
        ) : isFailed ? (
          <AlertTriangle className="w-3 h-3 text-red-400" />
        ) : (
          <span className="w-2 h-2 rounded-full bg-white/10 block" />
        )}
      </div>

      <div className="flex items-center gap-2 mb-3">
        <div className={`w-7 h-7 rounded-lg bg-white/5 flex items-center justify-center ${meta.color}`}>
          <Icon className="w-3.5 h-3.5" />
        </div>
        <div>
          <p className="text-xs font-semibold text-white">{meta.label}</p>
          <p className="text-[10px] text-slate-500 font-mono">{agentId}</p>
        </div>
      </div>

      {/* Progress bar */}
      <div className="h-1 bg-white/5 rounded-full overflow-hidden mb-2">
        <div
          className={`h-full rounded-full transition-all duration-500 ${
            isCompleted ? "bg-emerald-500" :
            isFailed ? "bg-red-500" :
            isStalled ? "bg-amber-500 animate-pulse" :
            isWorking ? `${meta.color.replace("text-", "bg-")} animate-pulse` :
            "bg-white/10"
          }`}
          style={{ width: `${state.progress}%` }}
        />
      </div>

      <div className="flex items-center justify-between mb-2">
        <p className="text-[10px] text-slate-500 truncate max-w-[120px]">
          {state.currentStep || (isWorking ? "Processing…" : state.status)}
        </p>
        {state.tokenCount > 0 && (
          <span className="text-[10px] text-slate-600 font-mono">{state.tokenCount}t</span>
        )}
      </div>

      {/* Recovery banner */}
      <RecoveryBanner agentId={agentId} banner={banner} isStalled={isStalled} />
    </div>
  );
}

function EventRow({ event }: { event: ReturnType<typeof useJobState>["state"]["events"][0] }) {
  const [expanded, setExpanded] = useState(false);
  const protocolColor = PROTOCOL_COLORS[event.protocol] ?? "bg-slate-500/20 text-slate-300 border-slate-500/30";

  return (
    <div className="border-b border-white/5 last:border-0">
      <button
        className="w-full flex items-center gap-3 px-4 py-2.5 hover:bg-white/3 transition-colors text-left"
        onClick={() => setExpanded(!expanded)}
      >
        <span className={`text-[9px] font-mono font-bold px-1.5 py-0.5 rounded border shrink-0 ${protocolColor}`}>
          {event.protocol}
        </span>
        <span className="text-xs text-slate-300 font-medium flex-1 truncate">{event.eventType}</span>
        {event.agentId && (
          <span className="text-[10px] text-slate-500 font-mono shrink-0">{event.agentId}</span>
        )}
        <span className="text-[10px] text-slate-600 shrink-0">
          {new Date(event.timestamp).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit", second: "2-digit" })}
        </span>
        <ChevronRight className={`w-3 h-3 text-slate-600 transition-transform shrink-0 ${expanded ? "rotate-90" : ""}`} />
      </button>
      {expanded && event.payload && (
        <div className="px-4 pb-3">
          <pre className="text-[10px] text-slate-400 bg-black/30 rounded-lg p-3 overflow-auto max-h-48 font-mono leading-relaxed">
            {JSON.stringify(event.payload, null, 2)}
          </pre>
        </div>
      )}
    </div>
  );
}

function A2UISurfaceCard({ surface }: { surface: ReturnType<typeof useJobState>["state"]["surfaces"][0] }) {
  const agentMeta = AGENT_META[surface.agentId];
  return (
    <div className="rounded-xl border border-amber-500/20 bg-amber-500/5 p-4">
      <div className="flex items-center gap-2 mb-3">
        <span className="text-[9px] font-mono font-bold px-1.5 py-0.5 rounded border bg-amber-500/20 text-amber-300 border-amber-500/30">A2UI</span>
        <span className="text-xs font-semibold text-white">{surface.title}</span>
        {agentMeta && <span className={`text-[10px] ${agentMeta.color} font-mono`}>{agentMeta.label}</span>}
      </div>
      {surface.components.map((comp: Record<string, unknown>, i) => {
        const type = comp.type as string;
        if (type === "progress_bar") {
          return (
            <div key={i} className="mb-2">
              <div className="flex justify-between text-[10px] text-slate-400 mb-1">
                <span>{comp.label as string}</span>
                <span>{comp.value as number}%</span>
              </div>
              <div className="h-1.5 bg-white/10 rounded-full overflow-hidden">
                <div className="h-full bg-amber-500 rounded-full transition-all duration-500" style={{ width: `${comp.value}%` }} />
              </div>
            </div>
          );
        }
        if (type === "stat_grid") {
          const stats = (comp.stats as Array<{ label: string; value: string | number }>) ?? [];
          return (
            <div key={i} className="grid grid-cols-2 gap-2 mt-2">
              {stats.map((s, j) => (
                <div key={j} className="bg-black/20 rounded-lg p-2">
                  <p className="text-[10px] text-slate-500">{s.label}</p>
                  <p className="text-sm font-bold text-white">{s.value}</p>
                </div>
              ))}
            </div>
          );
        }
        if (type === "text_block") {
          return (
            <p key={i} className="text-xs text-slate-300 mt-1">{comp.text as string}</p>
          );
        }
        return null;
      })}
    </div>
  );
}

export default function JobPage() {
  const params = useParams<{ jobId: string }>();
  const jobId = params.jobId;
  const [, navigate] = useLocation();
  const { state, handleEvent, reset } = useJobState(jobId);
  const [connected, setConnected] = useState(false);
  const [activeTab, setActiveTab] = useState<"agents" | "events" | "surfaces" | "recovery">("agents");

  const cancelMutation = trpc.transcreation.cancelJob.useMutation({
    onSuccess: () => toast.success("Job cancelled"),
  });

  const resolveHumanMutation = trpc.transcreation.resolveHumanInput.useMutation({
    onSuccess: () => toast.success("Decision submitted"),
  });

  // Hydrate state from persisted DB events on mount (fixes SSE race condition)
  const { data: historicEvents } = trpc.transcreation.getJobEvents.useQuery(
    { jobId: jobId!, limit: 500 },
    { enabled: !!jobId, refetchInterval: false, staleTime: Infinity }
  );

  useEffect(() => {
    if (jobId) {
      reset(jobId);
      setConnected(true);
    }
  }, [jobId, reset]);

  // Replay persisted events into state once loaded.
  // Track which jobId we have already hydrated to avoid double-replay on re-renders.
  const hydratedJobRef = useRef<string | null>(null);
  useEffect(() => {
    if (historicEvents && historicEvents.length > 0 && hydratedJobRef.current !== jobId) {
      hydratedJobRef.current = jobId ?? null;
      for (const ev of historicEvents) {
        handleEvent({
          protocol: ev.protocol as "A2A" | "AG-UI" | "A2UI" | "OTel" | "MCP",
          eventType: ev.eventType,
          jobId: ev.jobId,
          agentId: ev.agentId as import("../../../../shared/transcreationTypes").TranscreationAgentId | undefined,
          payload: ev.payload as Record<string, unknown>,
          timestamp: ev.timestamp,
        });
      }
    }
  }, [historicEvents, handleEvent, jobId]);

  useJobStream(jobId ?? null, (event) => {
    handleEvent(event);
  });

  const isTerminal = ["COMPLETED", "FAILED", "CANCELLED"].includes(state.status);
  const statusLabel = STATUS_LABELS[state.status] ?? state.status;

  // Recovery tab badge count
  const recoveryCount = state.recoveryHistory.length + state.stalledAgents.size;

  return (
    <div className="min-h-screen bg-[#0a0b0f] text-white flex flex-col">
      {/* Header */}
      <header className="border-b border-white/5 px-6 py-3 flex items-center justify-between shrink-0">
        <div className="flex items-center gap-3">
          <button onClick={() => navigate("/")} className="flex items-center gap-2 text-slate-400 hover:text-white transition-colors">
            <div className="w-6 h-6 rounded bg-gradient-to-br from-violet-500 to-cyan-500 flex items-center justify-center">
              <Zap className="w-3 h-3 text-white" />
            </div>
            <span className="text-xs font-semibold">TranscreateAI</span>
          </button>
          <span className="text-white/20">/</span>
          <span className="text-xs text-slate-400 font-mono">{jobId}</span>
        </div>
        <div className="flex items-center gap-3">
          {/* Active protocol badge */}
          {state.activeProtocol && (
            <span className={`text-[10px] font-mono font-bold px-2 py-0.5 rounded border animate-pulse ${PROTOCOL_COLORS[state.activeProtocol]}`}>
              {state.activeProtocol} active
            </span>
          )}
          {/* Stalled indicator in header */}
          {state.stalledAgents.size > 0 && (
            <span className="text-[10px] font-mono font-bold px-2 py-0.5 rounded border bg-amber-500/20 text-amber-300 border-amber-500/30 animate-pulse flex items-center gap-1">
              <AlertTriangle className="w-3 h-3" />
              {state.stalledAgents.size} stalled
            </span>
          )}
          {/* Connection indicator */}
          <div className="flex items-center gap-1.5 text-xs">
            {connected ? (
              <><Wifi className="w-3 h-3 text-emerald-400" /><span className="text-emerald-400">Live</span></>
            ) : (
              <><WifiOff className="w-3 h-3 text-red-400" /><span className="text-red-400">Disconnected</span></>
            )}
          </div>
          {/* Status */}
          <Badge className={`text-xs ${
            state.status === "COMPLETED" ? "bg-emerald-500/20 text-emerald-300 border-emerald-500/30" :
            state.status === "FAILED" ? "bg-red-500/20 text-red-300 border-red-500/30" :
            state.status === "CANCELLED" ? "bg-slate-500/20 text-slate-300 border-slate-500/30" :
            "bg-violet-500/20 text-violet-300 border-violet-500/30"
          }`}>
            {statusLabel}
          </Badge>
          {!isTerminal && (
            <Button
              size="sm"
              variant="outline"
              className="text-xs border-white/10 text-slate-400 hover:text-white hover:border-white/20 bg-transparent"
              onClick={() => cancelMutation.mutate({ jobId: jobId! })}
            >
              <X className="w-3 h-3 mr-1" />Cancel
            </Button>
          )}
          {state.status === "COMPLETED" && (
            <Button
              size="sm"
              className="text-xs bg-emerald-600 hover:bg-emerald-500 text-white"
              onClick={() => navigate(`/review/${jobId}`)}
            >
              Review & Download <ChevronRight className="w-3 h-3 ml-1" />
            </Button>
          )}
        </div>
      </header>

      {/* Human gate banner */}
      {state.humanGatePending && (
        <div className="border-b border-amber-500/30 bg-amber-500/10 px-6 py-3 flex items-center justify-between">
          <div className="flex items-center gap-2">
            <AlertTriangle className="w-4 h-4 text-amber-400" />
            <span className="text-sm font-medium text-amber-300">Human approval required before proceeding</span>
          </div>
          <div className="flex gap-2">
            <Button
              size="sm"
              className="text-xs bg-emerald-600 hover:bg-emerald-500 text-white"
              onClick={() => resolveHumanMutation.mutate({ jobId: jobId!, approved: true })}
            >
              Approve
            </Button>
            <Button
              size="sm"
              variant="outline"
              className="text-xs border-red-500/30 text-red-400 hover:bg-red-500/10 bg-transparent"
              onClick={() => resolveHumanMutation.mutate({ jobId: jobId!, approved: false })}
            >
              Reject
            </Button>
          </div>
        </div>
      )}

      <div className="flex-1 flex overflow-hidden">
        {/* Left: Tabs panel */}
        <div className="w-80 border-r border-white/5 flex flex-col shrink-0">
          {/* Tab nav */}
          <div className="flex border-b border-white/5">
            {(["agents", "events", "surfaces", "recovery"] as const).map((tab) => (
              <button
                key={tab}
                onClick={() => setActiveTab(tab)}
                className={`flex-1 py-2.5 text-[10px] font-medium transition-colors capitalize relative ${
                  activeTab === tab
                    ? "text-white border-b-2 border-violet-500"
                    : "text-slate-500 hover:text-slate-300"
                }`}
              >
                {tab === "events" ? `Events (${state.events.length})` :
                 tab === "surfaces" ? `A2UI (${state.surfaces.length})` :
                 tab === "recovery" ? (
                  <span className="flex items-center justify-center gap-1">
                    <ShieldAlert className="w-3 h-3" />
                    {recoveryCount > 0 && (
                      <span className={`text-[9px] font-bold px-1 rounded-full ${
                        state.stalledAgents.size > 0 ? "bg-amber-500/30 text-amber-300" : "bg-slate-600/50 text-slate-400"
                      }`}>
                        {recoveryCount}
                      </span>
                    )}
                  </span>
                 ) :
                 "Agents"}
              </button>
            ))}
          </div>

          {/* Tab content */}
          <div className="flex-1 overflow-y-auto">
            {activeTab === "agents" && (
              <div className="p-3 space-y-2">
                {(Object.keys(AGENT_META) as TranscreationAgentId[]).map((agentId) => (
                  <AgentCard
                    key={agentId}
                    agentId={agentId}
                    state={state.agents[agentId]}
                    banner={state.recoveryBanners[agentId]}
                    isStalled={state.stalledAgents.has(agentId)}
                  />
                ))}
              </div>
            )}
            {activeTab === "events" && (
              <div className="p-3 h-full">
                <TranscreationEventTimeline
                  events={state.events.map((e, i): TimelineEvent => ({
                    id: `${e.eventType}-${i}`,
                    type: e.eventType,
                    protocol: (e.protocol as TimelineEvent["protocol"]) ?? "A2A",
                    agentId: e.agentId ?? null,
                    timestamp: e.timestamp ?? Date.now(),
                    payload: e as unknown as Record<string, unknown>,
                  }))}
                  autoScroll
                />
              </div>
            )}
            {activeTab === "surfaces" && (
              <div className="p-3">
                <TranscreationA2UIPanel
                  surfaces={state.surfaces.map((s): A2UISurfaceType => ({
                    surfaceId: s.surfaceId,
                    title: s.title ?? s.surfaceId,
                    agentId: s.agentId ?? "orchestrator",
                    components: (s.components ?? []).map((c: Record<string, unknown>, ci: number) => ({
                      id: `${s.surfaceId}-c${ci}`,
                      type: (c["type"] as A2UISurfaceType["components"][0]["type"]) ?? "text",
                      props: (c["props"] as Record<string, unknown>) ?? c,
                    })),
                    dataModel: s.dataModel as Record<string, unknown> | undefined,
                  }))}
                />
              </div>
            )}
            {activeTab === "recovery" && (
              <div className="p-3">
                <div className="flex items-center gap-2 mb-3">
                  <ShieldAlert className="w-3.5 h-3.5 text-amber-400" />
                  <span className="text-xs font-semibold text-white">Self-Healing Log</span>
                  {state.metrics.retryCount > 0 && (
                    <Badge className="text-[9px] bg-orange-500/20 text-orange-300 border-orange-500/30 ml-auto">
                      {state.metrics.retryCount} retries
                    </Badge>
                  )}
                </div>
                {/* Active stall warnings */}
                {state.stalledAgents.size > 0 && (
                  <div className="mb-3 space-y-1.5">
                    <p className="text-[10px] text-slate-500 uppercase tracking-wider mb-1">Active Stalls</p>
                    {Array.from(state.stalledAgents).map((agentId) => (
                      <RecoveryBanner
                        key={agentId}
                        agentId={agentId}
                        isStalled={true}
                        heartbeatAge={state.agentHeartbeats[agentId]
                          ? Date.now() - state.agentHeartbeats[agentId]!.timestampMs
                          : undefined}
                      />
                    ))}
                  </div>
                )}
                {/* Active recovery banners */}
                {Object.keys(state.recoveryBanners).length > 0 && (
                  <div className="mb-3 space-y-1.5">
                    <p className="text-[10px] text-slate-500 uppercase tracking-wider mb-1">Active Recovery</p>
                    {(Object.keys(state.recoveryBanners) as TranscreationAgentId[]).map((agentId) => (
                      <RecoveryBanner
                        key={agentId}
                        agentId={agentId}
                        banner={state.recoveryBanners[agentId]}
                        isStalled={false}
                      />
                    ))}
                  </div>
                )}
                {/* Recovery history */}
                <div>
                  {state.recoveryHistory.length > 0 && (
                    <p className="text-[10px] text-slate-500 uppercase tracking-wider mb-2">History</p>
                  )}
                  <RecoveryHistoryPanel history={state.recoveryHistory} />
                </div>
              </div>
            )}
          </div>
        </div>

        {/* Right: Main content */}
        <div className="flex-1 overflow-y-auto p-6 space-y-6">
          {/* Pipeline flow */}
          <div className="rounded-xl border border-white/5 bg-white/2 p-5">
            <div className="flex items-center gap-2 mb-4">
              <Zap className="w-4 h-4 text-violet-400" />
              <h3 className="text-sm font-semibold text-white">Agent Pipeline</h3>
              {state.branch && (
                <Badge className="text-[10px] bg-violet-500/20 text-violet-300 border-violet-500/30 ml-auto">
                  Branch: {state.branch}
                </Badge>
              )}
            </div>
            <div className="flex items-center gap-1 overflow-x-auto pb-2">
              {(Object.keys(AGENT_META) as TranscreationAgentId[]).map((agentId, i) => {
                const meta = AGENT_META[agentId];
                const Icon = meta.icon;
                const agentState = state.agents[agentId];
                const isStalled = state.stalledAgents.has(agentId);
                const hasRecovery = !!state.recoveryBanners[agentId];
                return (
                  <div key={agentId} className="flex items-center gap-1 shrink-0">
                    <div className={`relative flex flex-col items-center gap-1 px-3 py-2 rounded-lg transition-all duration-300 ${
                      isStalled ? "bg-amber-500/10 ring-1 ring-amber-500/40" :
                      hasRecovery ? "bg-orange-500/10 ring-1 ring-orange-500/40" :
                      agentState.status === "working" ? "bg-white/10 ring-1 " + meta.ringColor :
                      agentState.status === "completed" ? "bg-white/5" :
                      agentState.status === "failed" ? "bg-red-500/10" :
                      "bg-white/2"
                    }`}>
                      {/* Stalled pulse overlay */}
                      {isStalled && (
                        <span className="absolute -top-1 -right-1 flex h-2.5 w-2.5">
                          <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-amber-400 opacity-75" />
                          <span className="relative inline-flex rounded-full h-2.5 w-2.5 bg-amber-500" />
                        </span>
                      )}
                      {/* Recovery indicator */}
                      {hasRecovery && !isStalled && (
                        <span className="absolute -top-1 -right-1 flex h-2.5 w-2.5">
                          <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-orange-400 opacity-75" />
                          <span className="relative inline-flex rounded-full h-2.5 w-2.5 bg-orange-500" />
                        </span>
                      )}
                      <Icon className={`w-4 h-4 ${
                        isStalled ? "text-amber-400" :
                        hasRecovery ? "text-orange-400" :
                        agentState.status === "working" ? meta.color :
                        agentState.status === "completed" ? "text-emerald-400" :
                        agentState.status === "failed" ? "text-red-400" :
                        "text-slate-600"
                      }`} />
                      <span className="text-[9px] text-slate-400">{meta.label}</span>
                    </div>
                    {i < Object.keys(AGENT_META).length - 1 && (
                      <ChevronRight className="w-3 h-3 text-white/10 shrink-0" />
                    )}
                  </div>
                );
              })}
            </div>
          </div>

          {/* Job Progress Panel */}
          <JobProgressPanel
            status={state.status.toLowerCase()}
            progress={{
              totalPages: state.metrics.pageCount ?? 0,
              processedPages: Math.min(state.metrics.pageCount ?? 0, state.metrics.overflowCount ?? 0),
              totalRegions: state.metrics.regionCount ?? 0,
              processedRegions: state.metrics.regionCount ?? 0,
              totalSegments: state.metrics.regionCount ?? 0,
              translatedSegments: state.metrics.retryCount ?? 0,
              currentBranch: state.branch ?? null,
              elapsedMs: state.metrics.totalLatencyMs ?? undefined,
            }}
          />

          {/* Metrics grid */}
          <div className="grid grid-cols-4 gap-3">
            {[
              { label: "Pages", value: state.metrics.pageCount || "—", icon: FileText, color: "text-cyan-400" },
              { label: "Regions", value: state.metrics.regionCount || "—", icon: Layers, color: "text-amber-400" },
              { label: "Tokens", value: state.metrics.totalTokens || "—", icon: Zap, color: "text-violet-400" },
              { label: "QA Issues", value: state.qaIssues.length || "—", icon: Activity, color: "text-rose-400" },
            ].map((m) => {
              const Icon = m.icon;
              return (
                <div key={m.label} className="rounded-xl border border-white/5 bg-white/2 p-4">
                  <div className="flex items-center gap-2 mb-2">
                    <Icon className={`w-3.5 h-3.5 ${m.color}`} />
                    <span className="text-[10px] text-slate-500 uppercase tracking-wider">{m.label}</span>
                  </div>
                  <p className="text-xl font-bold text-white">{m.value}</p>
                </div>
              );
            })}
          </div>

          {/* OTel Span waterfall */}
          {state.spans.length > 0 && (
            <div className="rounded-xl border border-white/5 bg-white/2 p-5">
              <div className="flex items-center gap-2 mb-4">
                <BarChart3 className="w-4 h-4 text-emerald-400" />
                <h3 className="text-sm font-semibold text-white">OTel Trace</h3>
                <Badge className="text-[10px] bg-emerald-500/20 text-emerald-300 border-emerald-500/30 ml-auto">
                  {state.spans.length} spans
                </Badge>
              </div>
              <div className="space-y-1.5">
                {state.spans.slice(-12).map((span) => {
                  const agentMeta = AGENT_META[span.agentId];
                  const duration = span.endTime ? span.endTime - span.startTime : null;
                  const maxDuration = Math.max(...state.spans.map((s) => (s.endTime ?? Date.now()) - s.startTime), 1);
                  const width = Math.max(4, ((((span.endTime ?? Date.now()) - span.startTime) / maxDuration) * 100));
                  const indent = span.parentSpanId ? "ml-4" : "";
                  return (
                    <div key={span.spanId} className={`flex items-center gap-3 ${indent}`}>
                      <span className="text-[10px] text-slate-500 font-mono w-28 truncate shrink-0">{span.operationName}</span>
                      <div className="flex-1 h-4 bg-white/5 rounded overflow-hidden">
                        <div
                          className={`h-full rounded transition-all duration-300 ${
                            span.status === "error" ? "bg-red-500/60" :
                            span.endTime ? (agentMeta?.color.replace("text-", "bg-") ?? "bg-slate-500") + "/60" :
                            (agentMeta?.color.replace("text-", "bg-") ?? "bg-slate-500") + "/30 animate-pulse"
                          }`}
                          style={{ width: `${width}%` }}
                        />
                      </div>
                      {duration && (
                        <span className="text-[10px] text-slate-600 font-mono w-14 text-right shrink-0">
                          {duration < 1000 ? `${duration}ms` : `${(duration / 1000).toFixed(1)}s`}
                        </span>
                      )}
                    </div>
                  );
                })}
              </div>
            </div>
          )}

          {/* QA Issues */}
          {state.qaIssues.length > 0 && (
            <div className="rounded-xl border border-white/5 bg-white/2 p-5">
              <div className="flex items-center gap-2 mb-4">
                <Activity className="w-4 h-4 text-rose-400" />
                <h3 className="text-sm font-semibold text-white">QA Issues</h3>
              </div>
              <div className="space-y-2">
                {state.qaIssues.map((issue) => (
                  <div key={issue.issueId} className={`rounded-lg border p-3 ${
                    issue.severity === "critical" ? "border-red-500/30 bg-red-500/5" :
                    issue.severity === "high" ? "border-orange-500/30 bg-orange-500/5" :
                    issue.severity === "medium" ? "border-amber-500/30 bg-amber-500/5" :
                    "border-white/10 bg-white/2"
                  }`}>
                    <div className="flex items-center gap-2 mb-1">
                      <Badge className={`text-[9px] ${
                        issue.severity === "critical" ? "bg-red-500/20 text-red-300 border-red-500/30" :
                        issue.severity === "high" ? "bg-orange-500/20 text-orange-300 border-orange-500/30" :
                        issue.severity === "medium" ? "bg-amber-500/20 text-amber-300 border-amber-500/30" :
                        "bg-slate-500/20 text-slate-300 border-slate-500/30"
                      }`}>
                        {issue.severity}
                      </Badge>
                      <span className="text-xs text-slate-400">{issue.category}</span>
                    </div>
                    <p className="text-xs text-slate-300">{issue.description}</p>
                    {issue.suggestion && (
                      <p className="text-[10px] text-slate-500 mt-1">→ {issue.suggestion}</p>
                    )}
                  </div>
                ))}
              </div>
            </div>
          )}

          {/* Completion state */}
          {state.status === "COMPLETED" && (
            <div className="rounded-xl border border-emerald-500/30 bg-emerald-500/5 p-6 text-center">
              <CheckCircle2 className="w-10 h-10 text-emerald-400 mx-auto mb-3" />
              <h3 className="text-lg font-bold text-white mb-1">Transcreation Complete</h3>
              <p className="text-sm text-slate-400 mb-4">
                All {state.metrics.pageCount || ""} pages have been translated and verified.
                {state.qaIssues.length > 0 && ` ${state.qaIssues.length} QA issues flagged for review.`}
                {state.recoveryHistory.length > 0 && ` ${state.recoveryHistory.length} self-healing event(s) occurred.`}
              </p>
              <Button
                className="bg-emerald-600 hover:bg-emerald-500 text-white"
                onClick={() => navigate(`/review/${jobId}`)}
              >
                Review & Download <ChevronRight className="w-4 h-4 ml-1" />
              </Button>
            </div>
          )}

          {state.status === "FAILED" && (
            <div className="rounded-xl border border-red-500/30 bg-red-500/5 p-6 text-center">
              <AlertTriangle className="w-10 h-10 text-red-400 mx-auto mb-3" />
              <h3 className="text-lg font-bold text-white mb-1">Pipeline Failed</h3>
              <p className="text-sm text-slate-400 mb-4">{state.errorMessage ?? "An unexpected error occurred."}</p>
              <Button variant="outline" className="border-white/10 text-slate-300 hover:text-white" onClick={() => navigate("/")}>
                Try Again
              </Button>
            </div>
          )}

          {state.status === "idle" && (
            <div className="rounded-xl border border-white/5 bg-white/2 p-8 text-center">
              <div className="flex items-center justify-center gap-2 mb-3">
                <span className="w-2 h-2 rounded-full bg-violet-500 animate-ping" />
                <Clock className="w-5 h-5 text-slate-500" />
              </div>
              <p className="text-sm text-slate-400">Connecting to agent pipeline…</p>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
