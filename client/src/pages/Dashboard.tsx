import { useState, useCallback } from "react";
import { trpc } from "@/lib/trpc";
import { useAgentStream } from "@/hooks/useAgentStream";
import { useAgentState } from "@/hooks/useAgentState";
import { toast } from "sonner";
import AgentMeshPanel from "@/components/AgentMeshPanel";
import EventTimeline from "@/components/EventTimeline";
import A2UISurfacePanel from "@/components/A2UISurfacePanel";
import OtelPanel from "@/components/OtelPanel";
import DemoControls from "@/components/DemoControls";
import ProtocolSwitcher from "@/components/ProtocolSwitcher";
import type { StreamEvent, BranchPath } from "../../../shared/agentTypes";

export default function Dashboard() {
  const { state, processEvent, reset } = useAgentState();
  const [allEvents, setAllEvents] = useState<StreamEvent[]>([]);
  const [activeTab, setActiveTab] = useState<"timeline" | "a2ui" | "otel">("timeline");

  const handleEvent = useCallback((event: StreamEvent) => {
    processEvent(event);
    setAllEvents(prev => {
      const next = [...prev, event];
      return next.length > 800 ? next.slice(next.length - 800) : next;
    });
  }, [processEvent]);

  const { connected } = useAgentStream({ onEvent: handleEvent });

  const startRunMutation = trpc.agent.startRun.useMutation({
    onSuccess: (data) => {
      toast.success(`Run started: ${data.runId}`, { description: "Dynamic workflow — branch selected by Planner" });
    },
    onError: (err) => {
      toast.error("Failed to start run", { description: err.message });
    },
  });

  const cancelRunMutation = trpc.agent.cancelRun.useMutation({
    onSuccess: () => toast.info("Cancellation requested"),
    onError: (err) => toast.error("Cancel failed", { description: err.message }),
  });

  const handleStartRun = useCallback((goal: string, forceBranch?: BranchPath) => {
    reset();
    setAllEvents([]);
    startRunMutation.mutate({ userGoal: goal, forceBranch });
  }, [reset, startRunMutation]);

  const handleCancelRun = useCallback(() => {
    if (state.run.runId) {
      cancelRunMutation.mutate({ runId: state.run.runId });
    }
  }, [state.run.runId, cancelRunMutation]);

  const otelEvents = allEvents.filter(e => e.protocol === "OTel");

  return (
    <div className="min-h-screen bg-background text-foreground flex flex-col">
      {/* Header */}
      <header className="border-b border-border/60 bg-card/50 backdrop-blur-sm sticky top-0 z-50">
        <div className="container flex items-center justify-between h-14">
          <div className="flex items-center gap-3">
            <div className="w-7 h-7 rounded-md bg-primary/20 border border-primary/30 flex items-center justify-center">
              <span className="text-xs font-bold text-primary">AP</span>
            </div>
            <div>
              <h1 className="text-sm font-semibold text-foreground leading-none">Agent Protocol Demo</h1>
              <p className="text-xs text-muted-foreground mt-0.5">A2A · AG-UI · A2UI · OTel — Dynamic Workflow</p>
            </div>
          </div>

          <div className="flex items-center gap-4">
            <ProtocolSwitcher activeProtocol={state.activeProtocol} />
            <div className="flex items-center gap-1.5">
              <div className={`w-1.5 h-1.5 rounded-full ${connected ? "bg-emerald-400 animate-status-pulse" : "bg-red-400"}`} />
              <span className="text-xs text-muted-foreground">{connected ? "SSE Connected" : "Reconnecting…"}</span>
            </div>
          </div>
        </div>
      </header>

      <div className="flex-1 container py-4 flex flex-col gap-4">
        {/* Demo Controls */}
        <DemoControls
          runState={state.run}
          onStartRun={handleStartRun}
          onCancelRun={handleCancelRun}
          isStarting={startRunMutation.isPending}
          isCancelling={cancelRunMutation.isPending}
          latestEvents={allEvents.slice(-5)}
        />

        {/* Agent Mesh Panel — always visible */}
        <AgentMeshPanel
          agents={state.agents}
          run={state.run}
          pipelineStage={state.pipelineStage}
          workflowGraph={state.workflowGraph}
        />

        {/* Tab selector */}
        <div className="flex items-center gap-1 p-1 bg-card/60 border border-border/60 rounded-lg w-fit">
          {(["timeline", "a2ui", "otel"] as const).map(tab => (
            <button
              key={tab}
              onClick={() => setActiveTab(tab)}
              className={`px-3 py-1.5 rounded-md text-xs font-medium transition-all duration-150 ${
                activeTab === tab
                  ? "bg-primary/20 text-primary border border-primary/30"
                  : "text-muted-foreground hover:text-foreground hover:bg-accent/50"
              }`}
            >
              {tab === "timeline" ? "Event Timeline" : tab === "a2ui" ? "A2UI Surfaces" : "OTel Traces"}
            </button>
          ))}
        </div>

        {/* Panel content */}
        <div className="flex-1 min-h-0">
          {activeTab === "timeline" && (
            <EventTimeline events={allEvents} activeProtocol={state.activeProtocol} />
          )}
          {activeTab === "a2ui" && (
            <A2UISurfacePanel surfaces={state.surfaces} />
          )}
          {activeTab === "otel" && (
            <OtelPanel events={otelEvents} runId={state.run.runId} />
          )}
        </div>
      </div>
    </div>
  );
}
