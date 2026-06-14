import { useState } from "react";
import { useParams, useLocation } from "wouter";
import { trpc } from "@/lib/trpc";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { toast } from "sonner";
import {
  Zap, ChevronLeft, Download, CheckCircle2, AlertTriangle,
  Edit3, Save, X, BarChart3, Activity, FileText, Globe
} from "lucide-react";

const SEVERITY_COLORS: Record<string, string> = {
  critical: "bg-red-500/20 text-red-300 border-red-500/30",
  high: "bg-orange-500/20 text-orange-300 border-orange-500/30",
  medium: "bg-amber-500/20 text-amber-300 border-amber-500/30",
  low: "bg-slate-500/20 text-slate-300 border-slate-500/30",
};

function TranslationUnitRow({
  unit,
  onSave,
}: {
  unit: {
    id: string;
    sourceText: string;
    firstTranslation: string | null;
    finalText: string | null;
    status: string;
    humanEdited: number;
    regionType: string;
    pageNumber: number | null;
  };
  onSave: (unitId: string, text: string) => void;
}) {
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState(unit.finalText ?? unit.firstTranslation ?? "");

  const displayText = unit.finalText ?? unit.firstTranslation ?? "";
  const isEdited = unit.humanEdited === 1;

  return (
    <div className={`rounded-xl border p-4 transition-all duration-200 ${
      isEdited ? "border-cyan-500/30 bg-cyan-500/5" :
      unit.status === "approved" ? "border-emerald-500/20 bg-white/2" :
      unit.status === "overflow" ? "border-amber-500/30 bg-amber-500/5" :
      "border-white/5 bg-white/2"
    }`}>
      <div className="flex items-center gap-2 mb-3">
        <Badge className="text-[9px] bg-white/10 text-slate-400 border-white/10">
                    {unit.regionType}
                  </Badge>
        {unit.pageNumber && (
          <span className="text-[10px] text-slate-500">p.{unit.pageNumber}</span>
        )}
        {isEdited && (
          <Badge className="text-[9px] bg-cyan-500/20 text-cyan-300 border-cyan-500/30">edited</Badge>
        )}
        {unit.status === "overflow" && (
          <Badge className="text-[9px] bg-amber-500/20 text-amber-300 border-amber-500/30">overflow</Badge>
        )}
        <div className="ml-auto flex gap-1">
          {!editing ? (
            <button
              onClick={() => setEditing(true)}
              className="text-[10px] text-slate-500 hover:text-white flex items-center gap-1 transition-colors"
            >
              <Edit3 className="w-3 h-3" /> Edit
            </button>
          ) : (
            <>
              <button
                onClick={() => { onSave(unit.id, draft); setEditing(false); }}
                className="text-[10px] text-emerald-400 hover:text-emerald-300 flex items-center gap-1 transition-colors"
              >
                <Save className="w-3 h-3" /> Save
              </button>
              <button
                onClick={() => { setDraft(displayText); setEditing(false); }}
                className="text-[10px] text-slate-500 hover:text-white flex items-center gap-1 transition-colors ml-2"
              >
                <X className="w-3 h-3" /> Cancel
              </button>
            </>
          )}
        </div>
      </div>

      <div className="grid grid-cols-2 gap-4">
        {/* Source */}
        <div>
          <p className="text-[10px] text-slate-500 uppercase tracking-wider mb-1.5 font-medium">Source</p>
          <p className="text-xs text-slate-300 leading-relaxed">{unit.sourceText}</p>
        </div>
        {/* Translation */}
        <div>
          <p className="text-[10px] text-slate-500 uppercase tracking-wider mb-1.5 font-medium">Translation</p>
          {editing ? (
            <textarea
              value={draft}
              onChange={(e) => setDraft(e.target.value)}
              className="w-full text-xs text-white bg-white/5 border border-white/10 rounded-lg p-2 resize-none focus:outline-none focus:border-cyan-500/50 leading-relaxed"
              rows={Math.max(3, displayText.split("\n").length)}
            />
          ) : (
            <p className="text-xs text-white leading-relaxed">{displayText || <span className="text-slate-600 italic">No translation</span>}</p>
          )}
        </div>
      </div>
    </div>
  );
}

export default function ReviewPage() {
  const params = useParams<{ jobId: string }>();
  const jobId = params.jobId;
  const [, navigate] = useLocation();
  const [activeTab, setActiveTab] = useState<"review" | "qa" | "otel">("review");

  const { data: units = [], refetch: refetchUnits } = trpc.transcreation.getTranslationUnits.useQuery(
    { jobId: jobId! },
    { enabled: !!jobId }
  );
  const { data: qaIssues = [], refetch: refetchQA } = trpc.transcreation.getQAIssues.useQuery(
    { jobId: jobId! },
    { enabled: !!jobId }
  );
  const { data: spans = [] } = trpc.transcreation.getJobSpans.useQuery(
    { jobId: jobId! },
    { enabled: !!jobId }
  );
  const { data: job } = trpc.transcreation.getJob.useQuery(
    { jobId: jobId! },
    { enabled: !!jobId }
  );

  const { data: downloadInfo, isLoading: downloadLoading } = trpc.transcreation.getDownloadUrl.useQuery(
    { jobId: jobId! },
    { enabled: !!jobId && job?.status === "COMPLETED", staleTime: 5 * 60 * 1000 }
  );

  const handleDownload = () => {
    if (!downloadInfo?.url) {
      toast.error("Download URL not available yet. Please wait for the job to complete.");
      return;
    }
    // Build the full URL if it's a relative path
    const fullUrl = downloadInfo.url.startsWith("http")
      ? downloadInfo.url
      : `${window.location.origin}${downloadInfo.url}`;
    const a = document.createElement("a");
    a.href = fullUrl;
    a.download = downloadInfo.filename;
    a.target = "_blank";
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    toast.success("Download started");
  };

  const updateUnitMutation = trpc.transcreation.updateTranslationUnit.useMutation({
    onSuccess: () => { toast.success("Translation updated"); refetchUnits(); },
    onError: (e) => toast.error("Failed to save: " + e.message),
  });

  const resolveIssueMutation = trpc.transcreation.resolveQAIssue.useMutation({
    onSuccess: () => { toast.success("Issue resolved"); refetchQA(); },
  });

  const handleSave = (unitId: string, text: string) => {
    updateUnitMutation.mutate({ unitId, finalText: text });
  };

  const openIssues = qaIssues.filter((i) => !i.resolved);
  const criticalCount = openIssues.filter((i) => i.severity === "critical").length;

  // OTel metrics
  const completedSpans = spans.filter((s) => s.endTimeMs);
  const totalLatency = completedSpans.reduce((sum, s) => sum + ((s.endTimeMs ?? 0) - s.startTimeMs), 0);
  const errorSpans = spans.filter((s) => s.status === "error");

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
          <button onClick={() => navigate(`/job/${jobId}`)} className="text-xs text-slate-400 hover:text-white transition-colors flex items-center gap-1">
            <ChevronLeft className="w-3 h-3" />{jobId}
          </button>
          <span className="text-white/20">/</span>
          <span className="text-xs text-white">Review</span>
        </div>
        <div className="flex items-center gap-3">
          {criticalCount > 0 && (
            <Badge className="text-xs bg-red-500/20 text-red-300 border-red-500/30">
              {criticalCount} critical
            </Badge>
          )}
          <Button
            size="sm"
            className="text-xs bg-gradient-to-r from-violet-600 to-cyan-600 hover:from-violet-500 hover:to-cyan-500 text-white disabled:opacity-50"
            onClick={handleDownload}
            disabled={downloadLoading || !downloadInfo?.url}
          >
            <Download className="w-3 h-3 mr-1" />
            {downloadLoading ? "Preparing…" : "Download Translation"}
          </Button>
        </div>
      </header>

      {/* Summary bar */}
      <div className="border-b border-white/5 px-6 py-3 flex items-center gap-6 bg-white/1">
        <div className="flex items-center gap-2">
          <FileText className="w-3.5 h-3.5 text-cyan-400" />
          <span className="text-xs text-slate-400">{units.length} segments</span>
        </div>
        <div className="flex items-center gap-2">
          <Globe className="w-3.5 h-3.5 text-emerald-400" />
          <span className="text-xs text-slate-400">
            {job?.sourceLanguage ?? "—"} → {job?.targetLanguage ?? "—"}
          </span>
        </div>
        <div className="flex items-center gap-2">
          <Activity className="w-3.5 h-3.5 text-rose-400" />
          <span className="text-xs text-slate-400">{openIssues.length} open QA issues</span>
        </div>
        <div className="flex items-center gap-2">
          <BarChart3 className="w-3.5 h-3.5 text-violet-400" />
          <span className="text-xs text-slate-400">{spans.length} OTel spans</span>
        </div>
      </div>

      {/* Tab nav */}
      <div className="border-b border-white/5 px-6 flex">
        {(["review", "qa", "otel"] as const).map((tab) => (
          <button
            key={tab}
            onClick={() => setActiveTab(tab)}
            className={`py-3 px-4 text-xs font-medium transition-colors capitalize ${
              activeTab === tab
                ? "text-white border-b-2 border-violet-500"
                : "text-slate-500 hover:text-slate-300"
            }`}
          >
            {tab === "review" ? `Bilingual Review (${units.length})` :
             tab === "qa" ? `QA Issues (${openIssues.length})` :
             `OTel Observability (${spans.length})`}
          </button>
        ))}
      </div>

      {/* Content */}
      <div className="flex-1 overflow-y-auto p-6">
        {activeTab === "review" && (
          <div className="max-w-5xl mx-auto space-y-3">
            {units.length === 0 ? (
              <div className="text-center py-16 text-slate-500 text-sm">
                No translation units found. The job may still be processing.
              </div>
            ) : (
              units.map((unit) => (
                <TranslationUnitRow
                  key={unit.id}
                  unit={unit as unknown as Parameters<typeof TranslationUnitRow>[0]["unit"]}
                  onSave={handleSave}
                />
              ))
            )}
          </div>
        )}

        {activeTab === "qa" && (
          <div className="max-w-3xl mx-auto space-y-3">
            {openIssues.length === 0 ? (
              <div className="text-center py-16">
                <CheckCircle2 className="w-10 h-10 text-emerald-400 mx-auto mb-3" />
                <p className="text-sm text-slate-400">No open QA issues</p>
              </div>
            ) : (
              openIssues.map((issue) => (
                <div
                  key={issue.id}
                  className={`rounded-xl border p-4 ${
                    issue.severity === "critical" ? "border-red-500/30 bg-red-500/5" :
                    issue.severity === "high" ? "border-orange-500/30 bg-orange-500/5" :
                    issue.severity === "medium" ? "border-amber-500/30 bg-amber-500/5" :
                    "border-white/10 bg-white/2"
                  }`}
                >
                  <div className="flex items-start justify-between gap-3">
                    <div className="flex-1">
                      <div className="flex items-center gap-2 mb-2">
                        <Badge className={`text-[9px] ${SEVERITY_COLORS[issue.severity] ?? SEVERITY_COLORS.low}`}>
                          {issue.severity}
                        </Badge>
                        <span className="text-xs text-slate-400 font-medium">{issue.type}</span>
                      </div>
                      <p className="text-xs text-slate-200 mb-1">{issue.description}</p>
                      {issue.suggestedFix && (
                        <p className="text-[10px] text-slate-500">
                          <span className="text-slate-600">Suggestion:</span> {issue.suggestedFix}
                        </p>
                      )}
                    </div>
                    <Button
                      size="sm"
                      variant="outline"
                      className="text-[10px] border-white/10 text-slate-400 hover:text-white hover:border-white/20 bg-transparent shrink-0"
                      onClick={() => resolveIssueMutation.mutate({ issueId: issue.id })}
                    >
                      Resolve
                    </Button>
                  </div>
                </div>
              ))
            )}

            {qaIssues.filter((i) => i.resolved).length > 0 && (
              <div className="mt-6">
                <p className="text-xs text-slate-500 mb-3 uppercase tracking-wider font-medium">Resolved</p>
                {qaIssues.filter((i) => i.resolved).map((issue) => (
                  <div key={issue.id} className="rounded-xl border border-white/5 bg-white/1 p-3 mb-2 opacity-50">
                    <div className="flex items-center gap-2">
                      <CheckCircle2 className="w-3 h-3 text-emerald-400" />
                      <span className="text-xs text-slate-400">{issue.description}</span>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        )}

        {activeTab === "otel" && (
          <div className="max-w-4xl mx-auto space-y-6">
            {/* Metrics */}
            <div className="grid grid-cols-4 gap-3">
              {[
                { label: "Total Spans", value: spans.length, color: "text-violet-400" },
                { label: "Completed", value: completedSpans.length, color: "text-emerald-400" },
                { label: "Errors", value: errorSpans.length, color: "text-red-400" },
                { label: "Total Latency", value: totalLatency > 0 ? `${(totalLatency / 1000).toFixed(1)}s` : "—", color: "text-cyan-400" },
              ].map((m) => (
                <div key={m.label} className="rounded-xl border border-white/5 bg-white/2 p-4">
                  <p className="text-[10px] text-slate-500 uppercase tracking-wider mb-1">{m.label}</p>
                  <p className={`text-xl font-bold ${m.color}`}>{m.value}</p>
                </div>
              ))}
            </div>

            {/* Span waterfall */}
            <div className="rounded-xl border border-white/5 bg-white/2 p-5">
              <div className="flex items-center gap-2 mb-4">
                <BarChart3 className="w-4 h-4 text-emerald-400" />
                <h3 className="text-sm font-semibold text-white">Distributed Trace Waterfall</h3>
              </div>
              {spans.length === 0 ? (
                <p className="text-xs text-slate-500 text-center py-8">No spans recorded</p>
              ) : (
                <div className="space-y-2">
                  {spans.map((span) => {
                    const duration = span.endTimeMs ? span.endTimeMs - span.startTimeMs : null;
                    const maxDuration = Math.max(...spans.map((s) => (s.endTimeMs ?? Date.now()) - s.startTimeMs), 1);
                    const width = Math.max(2, (((span.endTimeMs ?? Date.now()) - span.startTimeMs) / maxDuration) * 100);
                    const indent = span.parentSpanId ? "ml-6" : "";
                    const agentColor = {
                      "orchestrator": "bg-violet-500",
                      "layout-agent": "bg-cyan-500",
                      "context-agent": "bg-amber-500",
                      "translation-agent": "bg-emerald-500",
                      "wordsmith-agent": "bg-rose-500",
                      "qa-agent": "bg-blue-500",
                      "renderer-agent": "bg-indigo-500",
                    }[span.agentId] ?? "bg-slate-500";

                    return (
                      <div key={span.spanId} className={`flex items-center gap-3 ${indent}`}>
                        <div className="w-36 shrink-0">
                          <p className="text-[10px] text-slate-400 font-mono truncate">{span.operationName}</p>
                          <p className="text-[9px] text-slate-600 font-mono">{span.agentId}</p>
                        </div>
                        <div className="flex-1 h-5 bg-white/5 rounded overflow-hidden relative">
                          <div
                            className={`h-full rounded transition-all duration-300 ${agentColor}/60 ${!span.endTimeMs ? "animate-pulse" : ""}`}
                            style={{ width: `${width}%` }}
                          />
                          {span.status === "error" && (
                            <div className="absolute inset-0 flex items-center px-2">
                              <AlertTriangle className="w-3 h-3 text-red-400" />
                            </div>
                          )}
                        </div>
                        <div className="w-16 text-right shrink-0">
                          {duration ? (
                            <span className="text-[10px] text-slate-500 font-mono">
                              {duration < 1000 ? `${duration}ms` : `${(duration / 1000).toFixed(2)}s`}
                            </span>
                          ) : (
                            <span className="text-[10px] text-slate-600 font-mono">…</span>
                          )}
                        </div>
                        <Badge className={`text-[9px] shrink-0 ${
                          span.status === "ok" ? "bg-emerald-500/20 text-emerald-300 border-emerald-500/30" :
                          span.status === "error" ? "bg-red-500/20 text-red-300 border-red-500/30" :
                          "bg-slate-500/20 text-slate-300 border-slate-500/30"
                        }`}>
                          {span.status}
                        </Badge>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>

            {/* Span attributes */}
            {spans.length > 0 && (
              <div className="rounded-xl border border-white/5 bg-white/2 p-5">
                <h3 className="text-sm font-semibold text-white mb-4">Span Attributes</h3>
                <div className="space-y-2 max-h-64 overflow-y-auto">
                  {spans.filter((s) => s.attributes && Object.keys(JSON.parse(s.attributes as unknown as string || "{}")).length > 0).map((span) => {
                    let attrs: Record<string, unknown> = {};
                    try { attrs = JSON.parse(span.attributes as unknown as string || "{}"); } catch { /* ignore */ }
                    return (
                      <div key={span.spanId} className="rounded-lg bg-black/20 p-3">
                        <p className="text-[10px] text-slate-500 font-mono mb-2">{span.operationName}</p>
                        <div className="grid grid-cols-2 gap-1">
                          {Object.entries(attrs).slice(0, 6).map(([k, v]) => (
                            <div key={k} className="flex gap-2">
                              <span className="text-[9px] text-slate-600 font-mono">{k}:</span>
                              <span className="text-[9px] text-slate-400 font-mono truncate">{String(v)}</span>
                            </div>
                          ))}
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
