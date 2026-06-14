import { useState, useRef, useCallback } from "react";
import { useLocation } from "wouter";
import { trpc } from "@/lib/trpc";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { toast } from "sonner";
import {
  Upload, FileText, Image, Zap, Globe, Cpu, Eye, Download,
  ChevronRight, Sparkles, Layers, Activity
} from "lucide-react";

const LANGUAGES = [
  { code: "en", label: "English" },
  { code: "fr", label: "French" },
  { code: "de", label: "German" },
  { code: "es", label: "Spanish" },
  { code: "it", label: "Italian" },
  { code: "pt", label: "Portuguese" },
  { code: "zh", label: "Chinese (Simplified)" },
  { code: "ja", label: "Japanese" },
  { code: "ko", label: "Korean" },
  { code: "ar", label: "Arabic" },
  { code: "ru", label: "Russian" },
  { code: "nl", label: "Dutch" },
  { code: "pl", label: "Polish" },
  { code: "tr", label: "Turkish" },
  { code: "vi", label: "Vietnamese" },
];

const TONES = ["professional", "formal", "conversational", "technical", "creative", "academic"];
const DOMAINS = ["general", "legal", "medical", "financial", "technical", "marketing", "academic"];
const AUDIENCES = ["business professionals", "general public", "technical experts", "executives", "consumers"];

const PROTOCOL_BADGES = [
  { label: "A2A", color: "bg-violet-500/20 text-violet-300 border-violet-500/30", desc: "Agent-to-Agent task lifecycle" },
  { label: "AG-UI", color: "bg-cyan-500/20 text-cyan-300 border-cyan-500/30", desc: "Real-time event streaming" },
  { label: "A2UI", color: "bg-amber-500/20 text-amber-300 border-amber-500/30", desc: "Declarative surface rendering" },
  { label: "OTel", color: "bg-emerald-500/20 text-emerald-300 border-emerald-500/30", desc: "Distributed observability" },
  { label: "MCP", color: "bg-rose-500/20 text-rose-300 border-rose-500/30", desc: "Model Context Protocol tools" },
];

const AGENT_PIPELINE = [
  { id: "orchestrator", label: "Orchestrator", icon: Cpu, color: "text-violet-400" },
  { id: "layout-agent", label: "Layout", icon: Layers, color: "text-cyan-400" },
  { id: "context-agent", label: "Context", icon: Eye, color: "text-amber-400" },
  { id: "translation-agent", label: "Translate", icon: Globe, color: "text-emerald-400" },
  { id: "wordsmith-agent", label: "Wordsmith", icon: Sparkles, color: "text-rose-400" },
  { id: "qa-agent", label: "QA", icon: Activity, color: "text-blue-400" },
  { id: "renderer-agent", label: "Render", icon: Download, color: "text-indigo-400" },
];

export default function UploadPage() {
  const [, navigate] = useLocation();
  const [file, setFile] = useState<File | null>(null);
  const [isDragging, setIsDragging] = useState(false);
  const [sourceLang, setSourceLang] = useState("en");
  const [targetLang, setTargetLang] = useState("fr");
  const [tone, setTone] = useState("professional");
  const [domain, setDomain] = useState("general");
  const [audience, setAudience] = useState("business professionals");
  const [uploading, setUploading] = useState(false);
  const fileInputRef = useRef<HTMLInputElement>(null);

  const startJobMutation = trpc.transcreation.startJob.useMutation({
    onSuccess: (data) => {
      navigate(`/job/${data.jobId}`);
    },
    onError: (err) => {
      toast.error("Failed to start job: " + err.message);
      setUploading(false);
    },
  });

  const handleDrop = useCallback((e: React.DragEvent) => {
    e.preventDefault();
    setIsDragging(false);
    const dropped = e.dataTransfer.files[0];
    if (dropped) setFile(dropped);
  }, []);

  const handleFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const f = e.target.files?.[0];
    if (f) setFile(f);
  };

  const handleSubmit = async () => {
    if (!file) { toast.error("Please select a file"); return; }
    if (sourceLang === targetLang) { toast.error("Source and target languages must differ"); return; }
    setUploading(true);

    try {
      // Step 1: Upload file via multipart to /api/upload
      const formData = new FormData();
      formData.append("file", file);
      const uploadRes = await fetch("/api/upload", { method: "POST", body: formData });
      if (!uploadRes.ok) {
        const err = await uploadRes.json().catch(() => ({ error: "Upload failed" }));
        throw new Error(err.error || "Upload failed");
      }
      const { key: fileKey, fileName: uploadedName } = await uploadRes.json();

      // Step 2: Start the transcreation job with the S3 file key
      await startJobMutation.mutateAsync({
        fileName: uploadedName || file.name,
        inputFormat: file.type || "application/pdf",
        targetLanguage: targetLang,
        sourceLanguage: sourceLang,
        tone,
        domain,
        audience,
        fileKey,
      });
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : "Upload failed";
      toast.error(msg);
      setUploading(false);
    }
  };

  const getFileIcon = () => {
    if (!file) return null;
    if (file.type.includes("pdf")) return <FileText className="w-5 h-5 text-rose-400" />;
    if (file.type.includes("image")) return <Image className="w-5 h-5 text-cyan-400" />;
    return <FileText className="w-5 h-5 text-slate-400" />;
  };

  return (
    <div className="min-h-screen bg-[#0a0b0f] text-white">
      {/* Header */}
      <header className="border-b border-white/5 px-6 py-4">
        <div className="max-w-6xl mx-auto flex items-center justify-between">
          <div className="flex items-center gap-3">
            <div className="w-8 h-8 rounded-lg bg-gradient-to-br from-violet-500 to-cyan-500 flex items-center justify-center">
              <Zap className="w-4 h-4 text-white" />
            </div>
            <div>
              <h1 className="text-sm font-semibold text-white">TranscreateAI</h1>
              <p className="text-xs text-slate-500">Agentic Document Translation</p>
            </div>
          </div>
          <div className="flex items-center gap-2">
            {PROTOCOL_BADGES.map((b) => (
              <span
                key={b.label}
                className={`text-[10px] font-mono font-semibold px-2 py-0.5 rounded border ${b.color}`}
                title={b.desc}
              >
                {b.label}
              </span>
            ))}
          </div>
        </div>
      </header>

      <main className="max-w-6xl mx-auto px-6 py-12">
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-12 items-start">
          {/* Left: Upload + Settings */}
          <div className="space-y-6">
            <div>
              <h2 className="text-2xl font-bold text-white mb-1">Translate your document</h2>
              <p className="text-sm text-slate-400">
                Upload a PDF or image. Seven specialised agents will transcreate it preserving layout, tone, and formatting.
              </p>
            </div>

            {/* Drop zone */}
            <div
              className={`relative border-2 border-dashed rounded-xl p-8 text-center cursor-pointer transition-all duration-200 ${
                isDragging
                  ? "border-violet-500 bg-violet-500/10"
                  : file
                  ? "border-cyan-500/50 bg-cyan-500/5"
                  : "border-white/10 bg-white/2 hover:border-white/20 hover:bg-white/5"
              }`}
              onDragOver={(e) => { e.preventDefault(); setIsDragging(true); }}
              onDragLeave={() => setIsDragging(false)}
              onDrop={handleDrop}
              onClick={() => fileInputRef.current?.click()}
            >
              <input
                ref={fileInputRef}
                type="file"
                accept=".pdf,.png,.jpg,.jpeg,.tiff,.webp"
                className="hidden"
                onChange={handleFileChange}
              />
              {file ? (
                <div className="flex items-center justify-center gap-3">
                  {getFileIcon()}
                  <div className="text-left">
                    <p className="text-sm font-medium text-white">{file.name}</p>
                    <p className="text-xs text-slate-400">{(file.size / 1024).toFixed(1)} KB · {file.type || "unknown type"}</p>
                  </div>
                  <button
                    className="ml-4 text-xs text-slate-500 hover:text-white transition-colors"
                    onClick={(e) => { e.stopPropagation(); setFile(null); }}
                  >
                    Remove
                  </button>
                </div>
              ) : (
                <div>
                  <Upload className="w-8 h-8 text-slate-500 mx-auto mb-3" />
                  <p className="text-sm text-slate-300 font-medium">Drop your document here</p>
                  <p className="text-xs text-slate-500 mt-1">PDF, PNG, JPG, TIFF — up to 20 MB</p>
                </div>
              )}
            </div>

            {/* Language pair */}
            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="text-xs text-slate-400 mb-1.5 block font-medium">Source Language</label>
                <Select value={sourceLang} onValueChange={setSourceLang}>
                  <SelectTrigger className="bg-white/5 border-white/10 text-white text-sm">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent className="bg-[#1a1b1f] border-white/10">
                    {LANGUAGES.map((l) => (
                      <SelectItem key={l.code} value={l.code} className="text-white hover:bg-white/10">
                        {l.label}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
              <div>
                <label className="text-xs text-slate-400 mb-1.5 block font-medium">Target Language</label>
                <Select value={targetLang} onValueChange={setTargetLang}>
                  <SelectTrigger className="bg-white/5 border-white/10 text-white text-sm">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent className="bg-[#1a1b1f] border-white/10">
                    {LANGUAGES.map((l) => (
                      <SelectItem key={l.code} value={l.code} className="text-white hover:bg-white/10">
                        {l.label}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
            </div>

            {/* Style settings */}
            <div className="grid grid-cols-3 gap-3">
              <div>
                <label className="text-xs text-slate-400 mb-1.5 block font-medium">Tone</label>
                <Select value={tone} onValueChange={setTone}>
                  <SelectTrigger className="bg-white/5 border-white/10 text-white text-sm">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent className="bg-[#1a1b1f] border-white/10">
                    {TONES.map((t) => (
                      <SelectItem key={t} value={t} className="text-white hover:bg-white/10 capitalize">{t}</SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
              <div>
                <label className="text-xs text-slate-400 mb-1.5 block font-medium">Domain</label>
                <Select value={domain} onValueChange={setDomain}>
                  <SelectTrigger className="bg-white/5 border-white/10 text-white text-sm">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent className="bg-[#1a1b1f] border-white/10">
                    {DOMAINS.map((d) => (
                      <SelectItem key={d} value={d} className="text-white hover:bg-white/10 capitalize">{d}</SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
              <div>
                <label className="text-xs text-slate-400 mb-1.5 block font-medium">Audience</label>
                <Select value={audience} onValueChange={setAudience}>
                  <SelectTrigger className="bg-white/5 border-white/10 text-white text-sm">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent className="bg-[#1a1b1f] border-white/10">
                    {AUDIENCES.map((a) => (
                      <SelectItem key={a} value={a} className="text-white hover:bg-white/10">{a}</SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
            </div>

            <Button
              onClick={handleSubmit}
              disabled={!file || uploading}
              className="w-full bg-gradient-to-r from-violet-600 to-cyan-600 hover:from-violet-500 hover:to-cyan-500 text-white font-semibold py-3 rounded-lg transition-all duration-200 disabled:opacity-40"
            >
              {uploading ? (
                <span className="flex items-center gap-2">
                  <span className="w-4 h-4 border-2 border-white/30 border-t-white rounded-full animate-spin" />
                  Starting pipeline…
                </span>
              ) : (
                <span className="flex items-center gap-2">
                  <Zap className="w-4 h-4" />
                  Start Transcreation
                  <ChevronRight className="w-4 h-4" />
                </span>
              )}
            </Button>
          </div>

          {/* Right: Agent pipeline visualization */}
          <div className="space-y-6">
            <div>
              <h3 className="text-sm font-semibold text-slate-300 mb-1">Seven-Agent Pipeline</h3>
              <p className="text-xs text-slate-500">Each agent handles a specialised role in the transcreation workflow</p>
            </div>

            <div className="space-y-2">
              {AGENT_PIPELINE.map((agent, i) => {
                const Icon = agent.icon;
                return (
                  <div key={agent.id} className="flex items-center gap-3">
                    <div className="flex flex-col items-center">
                      <div className={`w-8 h-8 rounded-lg bg-white/5 border border-white/10 flex items-center justify-center ${agent.color}`}>
                        <Icon className="w-4 h-4" />
                      </div>
                      {i < AGENT_PIPELINE.length - 1 && (
                        <div className="w-px h-4 bg-white/10 mt-1" />
                      )}
                    </div>
                    <div className="flex-1 py-1">
                      <p className="text-xs font-medium text-white">{agent.label} Agent</p>
                      <p className="text-[10px] text-slate-500 font-mono">{agent.id}</p>
                    </div>
                    <div className="flex gap-1">
                      {i === 0 && <Badge className="text-[9px] bg-violet-500/20 text-violet-300 border-violet-500/30 px-1.5">A2A</Badge>}
                      {(i === 1 || i === 2) && <Badge className="text-[9px] bg-rose-500/20 text-rose-300 border-rose-500/30 px-1.5">MCP</Badge>}
                      {i >= 3 && <Badge className="text-[9px] bg-cyan-500/20 text-cyan-300 border-cyan-500/30 px-1.5">AG-UI</Badge>}
                      {i === 5 && <Badge className="text-[9px] bg-amber-500/20 text-amber-300 border-amber-500/30 px-1.5">A2UI</Badge>}
                    </div>
                  </div>
                );
              })}
            </div>

            {/* Protocol legend */}
            <div className="rounded-xl border border-white/5 bg-white/2 p-4 space-y-3">
              <p className="text-xs font-semibold text-slate-400 uppercase tracking-wider">Protocol Layers</p>
              <div className="space-y-2">
                {PROTOCOL_BADGES.map((b) => (
                  <div key={b.label} className="flex items-center gap-2">
                    <span className={`text-[10px] font-mono font-semibold px-2 py-0.5 rounded border ${b.color} w-14 text-center`}>
                      {b.label}
                    </span>
                    <span className="text-xs text-slate-400">{b.desc}</span>
                  </div>
                ))}
              </div>
            </div>
          </div>
        </div>
      </main>
    </div>
  );
}
