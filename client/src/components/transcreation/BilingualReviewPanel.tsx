import { useState } from "react";
import { CheckCircle, Edit3, RotateCcw, ChevronDown, ChevronUp } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";

export interface TranslationUnit {
  id: string;
  regionId: string;
  pageNumber: number;
  regionType: string;
  sourceText: string;
  firstTranslation: string;
  finalTranslation?: string | null;
  wordsmithTranslation?: string | null;
  translationConfidence?: number | null;
  overflowResolved?: boolean | null;
  approved?: boolean | null;
}

interface BilingualReviewPanelProps {
  units: TranslationUnit[];
  sourceLang: string;
  targetLang: string;
  onApprove?: (unitId: string) => void;
  onEdit?: (unitId: string, newText: string) => void;
}

const REGION_TYPE_LABELS: Record<string, string> = {
  heading: "Heading",
  subheading: "Subheading",
  body: "Body",
  caption: "Caption",
  footnote: "Footnote",
  header: "Header",
  footer: "Footer",
  table_cell: "Table Cell",
  list_item: "List Item",
  callout: "Callout",
};

function SegmentRow({
  unit,
  sourceLang,
  targetLang,
  onApprove,
  onEdit,
}: {
  unit: TranslationUnit;
  sourceLang: string;
  targetLang: string;
  onApprove?: (id: string) => void;
  onEdit?: (id: string, text: string) => void;
}) {
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState(unit.finalTranslation ?? unit.wordsmithTranslation ?? unit.firstTranslation);
  const [expanded, setExpanded] = useState(false);

  const displayTranslation = unit.finalTranslation ?? unit.wordsmithTranslation ?? unit.firstTranslation;
  const confidence = unit.translationConfidence ?? null;
  const hasAlternate = unit.wordsmithTranslation && unit.wordsmithTranslation !== unit.firstTranslation;

  const confidenceColor =
    confidence === null ? "text-muted-foreground" :
    confidence >= 0.85 ? "text-emerald-400" :
    confidence >= 0.65 ? "text-amber-400" : "text-red-400";

  return (
    <div
      className={`border rounded-lg overflow-hidden transition-all duration-200 ${
        unit.approved ? "border-emerald-500/30 bg-emerald-500/5" : "border-border bg-card"
      }`}
    >
      {/* Header row */}
      <div className="flex items-center gap-2 px-3 py-2 border-b border-border/50">
        <Badge variant="outline" className="text-xs font-mono text-muted-foreground">
          p{unit.pageNumber}
        </Badge>
        <Badge variant="outline" className="text-xs">
          {REGION_TYPE_LABELS[unit.regionType] ?? unit.regionType}
        </Badge>
        {unit.overflowResolved && (
          <Badge variant="outline" className="text-xs text-amber-400 border-amber-400/30">
            overflow resolved
          </Badge>
        )}
        {confidence !== null && (
          <span className={`text-xs font-mono ml-auto ${confidenceColor}`}>
            {Math.round(confidence * 100)}% conf
          </span>
        )}
        {unit.approved && (
          <CheckCircle className="w-4 h-4 text-emerald-400 ml-1" />
        )}
      </div>

      {/* Bilingual content */}
      <div className="grid grid-cols-2 divide-x divide-border/50">
        {/* Source */}
        <div className="p-3">
          <div className="text-xs text-muted-foreground mb-1 uppercase tracking-wider font-mono">
            {sourceLang}
          </div>
          <p className="text-sm text-foreground/80 leading-relaxed">{unit.sourceText}</p>
        </div>

        {/* Target */}
        <div className="p-3">
          <div className="flex items-center justify-between mb-1">
            <span className="text-xs text-muted-foreground uppercase tracking-wider font-mono">
              {targetLang}
            </span>
            <div className="flex gap-1">
              {hasAlternate && (
                <button
                  onClick={() => setExpanded(!expanded)}
                  className="text-muted-foreground hover:text-foreground transition-colors"
                  title="Show alternate translation"
                >
                  {expanded ? <ChevronUp className="w-3.5 h-3.5" /> : <ChevronDown className="w-3.5 h-3.5" />}
                </button>
              )}
              {!unit.approved && onEdit && (
                <button
                  onClick={() => setEditing(!editing)}
                  className="text-muted-foreground hover:text-foreground transition-colors"
                >
                  <Edit3 className="w-3.5 h-3.5" />
                </button>
              )}
            </div>
          </div>

          {editing ? (
            <div className="space-y-2">
              <Textarea
                value={draft}
                onChange={(e) => setDraft(e.target.value)}
                className="text-sm min-h-[80px] bg-background/50"
                autoFocus
              />
              <div className="flex gap-2">
                <Button
                  size="sm"
                  variant="default"
                  className="h-7 text-xs"
                  onClick={() => {
                    onEdit?.(unit.id, draft);
                    setEditing(false);
                  }}
                >
                  Save
                </Button>
                <Button
                  size="sm"
                  variant="ghost"
                  className="h-7 text-xs"
                  onClick={() => {
                    setDraft(displayTranslation);
                    setEditing(false);
                  }}
                >
                  <RotateCcw className="w-3 h-3 mr-1" /> Revert
                </Button>
              </div>
            </div>
          ) : (
            <p className="text-sm text-foreground leading-relaxed">{displayTranslation}</p>
          )}

          {expanded && hasAlternate && (
            <div className="mt-2 pt-2 border-t border-border/50">
              <div className="text-xs text-muted-foreground mb-1">First translation:</div>
              <p className="text-xs text-foreground/60 leading-relaxed">{unit.firstTranslation}</p>
            </div>
          )}
        </div>
      </div>

      {/* Approve button */}
      {!unit.approved && onApprove && (
        <div className="px-3 py-2 border-t border-border/50 flex justify-end">
          <Button
            size="sm"
            variant="outline"
            className="h-7 text-xs border-emerald-500/40 text-emerald-400 hover:bg-emerald-500/10"
            onClick={() => onApprove(unit.id)}
          >
            <CheckCircle className="w-3 h-3 mr-1" /> Approve
          </Button>
        </div>
      )}
    </div>
  );
}

export default function BilingualReviewPanel({
  units,
  sourceLang,
  targetLang,
  onApprove,
  onEdit,
}: BilingualReviewPanelProps) {
  const [filter, setFilter] = useState<"all" | "pending" | "approved">("all");
  const [pageFilter, setPageFilter] = useState<number | null>(null);

  const pages = Array.from(new Set(units.map((u) => u.pageNumber))).sort((a, b) => a - b);

  const filtered = units.filter((u) => {
    if (filter === "approved" && !u.approved) return false;
    if (filter === "pending" && u.approved) return false;
    if (pageFilter !== null && u.pageNumber !== pageFilter) return false;
    return true;
  });

  const approvedCount = units.filter((u) => u.approved).length;

  if (units.length === 0) {
    return (
      <div className="flex flex-col items-center justify-center py-16 text-muted-foreground">
        <Edit3 className="w-8 h-8 mb-3 opacity-40" />
        <p className="text-sm">No translation units found.</p>
        <p className="text-xs mt-1">The job may still be processing.</p>
      </div>
    );
  }

  return (
    <div className="flex flex-col gap-4">
      {/* Toolbar */}
      <div className="flex items-center gap-3 flex-wrap">
        <div className="flex gap-1 rounded-lg border border-border p-0.5 bg-muted/30">
          {(["all", "pending", "approved"] as const).map((f) => (
            <button
              key={f}
              onClick={() => setFilter(f)}
              className={`px-3 py-1 text-xs rounded-md transition-all ${
                filter === f
                  ? "bg-primary text-primary-foreground"
                  : "text-muted-foreground hover:text-foreground"
              }`}
            >
              {f === "all" ? `All (${units.length})` :
               f === "approved" ? `Approved (${approvedCount})` :
               `Pending (${units.length - approvedCount})`}
            </button>
          ))}
        </div>

        {pages.length > 1 && (
          <div className="flex gap-1 flex-wrap">
            <button
              onClick={() => setPageFilter(null)}
              className={`px-2 py-1 text-xs rounded border transition-all ${
                pageFilter === null
                  ? "border-primary/50 bg-primary/10 text-primary"
                  : "border-border text-muted-foreground hover:text-foreground"
              }`}
            >
              All pages
            </button>
            {pages.map((p) => (
              <button
                key={p}
                onClick={() => setPageFilter(p)}
                className={`px-2 py-1 text-xs rounded border transition-all ${
                  pageFilter === p
                    ? "border-primary/50 bg-primary/10 text-primary"
                    : "border-border text-muted-foreground hover:text-foreground"
                }`}
              >
                p{p}
              </button>
            ))}
          </div>
        )}

        <div className="ml-auto text-xs text-muted-foreground">
          {approvedCount}/{units.length} approved
        </div>
      </div>

      {/* Progress bar */}
      <div className="h-1 rounded-full bg-muted overflow-hidden">
        <div
          className="h-full bg-emerald-500 transition-all duration-500"
          style={{ width: `${units.length > 0 ? (approvedCount / units.length) * 100 : 0}%` }}
        />
      </div>

      {/* Segment list */}
      <div className="flex flex-col gap-3">
        {filtered.length === 0 ? (
          <div className="text-center py-8 text-muted-foreground text-sm">
            No segments match the current filter.
          </div>
        ) : (
          filtered.map((unit) => (
            <SegmentRow
              key={unit.id}
              unit={unit}
              sourceLang={sourceLang}
              targetLang={targetLang}
              onApprove={onApprove}
              onEdit={onEdit}
            />
          ))
        )}
      </div>
    </div>
  );
}
