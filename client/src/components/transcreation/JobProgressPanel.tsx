import { FileText, GitBranch, Layers, Clock } from "lucide-react";
import { Badge } from "@/components/ui/badge";

export interface JobProgress {
  totalPages: number;
  processedPages: number;
  totalRegions: number;
  processedRegions: number;
  totalSegments: number;
  translatedSegments: number;
  currentBranch?: string | null;
  branchReason?: string | null;
  elapsedMs?: number;
  estimatedRemainingMs?: number;
}

interface JobProgressPanelProps {
  progress: JobProgress;
  status: string;
}

const BRANCH_LABELS: Record<string, { label: string; color: string }> = {
  "digital-pdf": { label: "Digital PDF", color: "text-sky-400" },
  "image-ocr": { label: "Image + OCR", color: "text-amber-400" },
  "scanned-pdf": { label: "Scanned PDF + OCR", color: "text-orange-400" },
  "mixed-content": { label: "Mixed Content", color: "text-violet-400" },
  "text-only": { label: "Text Only", color: "text-emerald-400" },
};

function formatDuration(ms: number): string {
  if (ms < 1000) return `${ms}ms`;
  if (ms < 60000) return `${(ms / 1000).toFixed(1)}s`;
  const m = Math.floor(ms / 60000);
  const s = Math.floor((ms % 60000) / 1000);
  return `${m}m ${s}s`;
}

function ProgressBar({ value, max, color = "bg-primary" }: { value: number; max: number; color?: string }) {
  const pct = max > 0 ? Math.min(100, (value / max) * 100) : 0;
  return (
    <div className="h-1.5 rounded-full bg-muted overflow-hidden">
      <div
        className={`h-full ${color} transition-all duration-500`}
        style={{ width: `${pct}%` }}
      />
    </div>
  );
}

export default function JobProgressPanel({ progress, status }: JobProgressPanelProps) {
  const pagesPct = progress.totalPages > 0
    ? Math.round((progress.processedPages / progress.totalPages) * 100) : 0;
  const regionsPct = progress.totalRegions > 0
    ? Math.round((progress.processedRegions / progress.totalRegions) * 100) : 0;
  const segmentsPct = progress.totalSegments > 0
    ? Math.round((progress.translatedSegments / progress.totalSegments) * 100) : 0;

  const branch = progress.currentBranch ? BRANCH_LABELS[progress.currentBranch] : null;

  return (
    <div className="rounded-xl border border-border bg-card p-4 space-y-4">
      {/* Header */}
      <div className="flex items-center justify-between">
        <h3 className="text-sm font-semibold text-foreground">Job Progress</h3>
        <div className="flex items-center gap-2">
          {status === "processing" && (
            <span className="flex items-center gap-1.5 text-xs text-sky-400">
              <span className="w-1.5 h-1.5 rounded-full bg-sky-400 animate-status-pulse" />
              Processing
            </span>
          )}
          {status === "completed" && (
            <span className="text-xs text-emerald-400">Completed</span>
          )}
          {status === "failed" && (
            <span className="text-xs text-red-400">Failed</span>
          )}
        </div>
      </div>

      {/* Branch indicator */}
      {branch && (
        <div className="flex items-center gap-2 rounded-lg border border-border/50 bg-muted/20 px-3 py-2">
          <GitBranch className="w-3.5 h-3.5 text-muted-foreground" />
          <span className="text-xs text-muted-foreground">Branch:</span>
          <span className={`text-xs font-medium ${branch.color}`}>{branch.label}</span>
          {progress.branchReason && (
            <span className="text-xs text-muted-foreground ml-1 truncate">— {progress.branchReason}</span>
          )}
        </div>
      )}

      {/* Progress metrics */}
      <div className="space-y-3">
        {/* Pages */}
        <div className="space-y-1.5">
          <div className="flex items-center justify-between text-xs">
            <span className="flex items-center gap-1.5 text-muted-foreground">
              <FileText className="w-3.5 h-3.5" /> Pages
            </span>
            <span className="font-mono text-foreground">
              {progress.processedPages} / {progress.totalPages}
              <span className="text-muted-foreground ml-1">({pagesPct}%)</span>
            </span>
          </div>
          <ProgressBar value={progress.processedPages} max={progress.totalPages} color="bg-sky-500" />
        </div>

        {/* Regions */}
        <div className="space-y-1.5">
          <div className="flex items-center justify-between text-xs">
            <span className="flex items-center gap-1.5 text-muted-foreground">
              <Layers className="w-3.5 h-3.5" /> Regions
            </span>
            <span className="font-mono text-foreground">
              {progress.processedRegions} / {progress.totalRegions}
              <span className="text-muted-foreground ml-1">({regionsPct}%)</span>
            </span>
          </div>
          <ProgressBar value={progress.processedRegions} max={progress.totalRegions} color="bg-violet-500" />
        </div>

        {/* Segments */}
        <div className="space-y-1.5">
          <div className="flex items-center justify-between text-xs">
            <span className="flex items-center gap-1.5 text-muted-foreground">
              <Badge variant="outline" className="text-[10px] px-1 py-0 h-4">TU</Badge>
              Translation Units
            </span>
            <span className="font-mono text-foreground">
              {progress.translatedSegments} / {progress.totalSegments}
              <span className="text-muted-foreground ml-1">({segmentsPct}%)</span>
            </span>
          </div>
          <ProgressBar value={progress.translatedSegments} max={progress.totalSegments} color="bg-emerald-500" />
        </div>
      </div>

      {/* Timing */}
      {(progress.elapsedMs !== undefined || progress.estimatedRemainingMs !== undefined) && (
        <div className="flex items-center gap-4 pt-1 border-t border-border/50">
          {progress.elapsedMs !== undefined && (
            <div className="flex items-center gap-1.5 text-xs text-muted-foreground">
              <Clock className="w-3.5 h-3.5" />
              <span>Elapsed: <span className="text-foreground font-mono">{formatDuration(progress.elapsedMs)}</span></span>
            </div>
          )}
          {progress.estimatedRemainingMs !== undefined && progress.estimatedRemainingMs > 0 && (
            <div className="text-xs text-muted-foreground">
              ETA: <span className="text-foreground font-mono">{formatDuration(progress.estimatedRemainingMs)}</span>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
