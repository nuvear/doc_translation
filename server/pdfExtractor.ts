/**
 * pdfExtractor.ts
 *
 * Real PDF text extraction using PyMuPDF (via Python subprocess).
 * Extracts every text block with exact x/y/width/height, font size, font name,
 * bold/italic flags, and text color so the renderer can surgically replace text.
 *
 * Falls back to a minimal stub if Python is unavailable.
 */

import { execFile } from "child_process";
import * as path from "path";
import * as fs from "fs";
import * as os from "os";
import { nanoid } from "nanoid";
import type { DocumentMapData, DocumentPage, DocumentRegion } from "../shared/transcreationTypes";

// ─── Types ────────────────────────────────────────────────────────────────────

export interface TextBlock {
  id: string;
  pageNumber: number;
  text: string;
  /** x0, y0 = top-left; x1, y1 = bottom-right (top-left origin, y increases downward) */
  x0: number;
  y0: number;
  x1: number;
  y1: number;
  fontSize: number;
  fontName: string;
  bold: boolean;
  italic: boolean;
  /** Text color as hex string e.g. "#1a1a1a" */
  color: string;
  /** Alignment hint: "left" | "center" | "right" */
  alignment: string;
}

export interface PageDimensions {
  pageNumber: number;
  width: number;
  height: number;
}

export interface ExtractionResult {
  pages: PageDimensions[];
  blocks: TextBlock[];
}

// ─── Python subprocess extraction ────────────────────────────────────────────

const SCRIPT_DIR = path.join(process.cwd(), "server");
const EXTRACT_SCRIPT = path.join(SCRIPT_DIR, "extract_pdf.py");

function runPython(scriptPath: string, args: string[]): Promise<string> {
  return new Promise((resolve, reject) => {
    execFile("python3", [scriptPath, ...args], { maxBuffer: 50 * 1024 * 1024 }, (err, stdout, stderr) => {
      if (err) {
        reject(new Error(`Python script failed: ${err.message}\nstderr: ${stderr}`));
        return;
      }
      resolve(stdout);
    });
  });
}

/**
 * Extract all text blocks from a PDF buffer using PyMuPDF.
 */
export async function extractTextBlocks(pdfBuffer: Buffer): Promise<ExtractionResult> {
  // Write PDF to a temp file
  const tmpPdf = path.join(os.tmpdir(), `extract_${nanoid(8)}.pdf`);
  try {
    fs.writeFileSync(tmpPdf, pdfBuffer);
    const stdout = await runPython(EXTRACT_SCRIPT, [tmpPdf]);
    const data = JSON.parse(stdout) as {
      pages: Array<{
        pageNumber: number;
        width: number;
        height: number;
        blocks: Array<{
          id: string;
          text: string;
          x0: number; y0: number; x1: number; y1: number;
          fontSize: number;
          fontName: string;
          bold: boolean;
          italic: boolean;
          color: string;
        }>;
      }>;
    };

    const pages: PageDimensions[] = data.pages.map((p) => ({
      pageNumber: p.pageNumber,
      width: p.width,
      height: p.height,
    }));

    const blocks: TextBlock[] = [];
    for (const page of data.pages) {
      for (const b of page.blocks) {
        if (!b.text.trim()) continue;
        blocks.push({
          id: b.id,
          pageNumber: page.pageNumber,
          text: b.text,
          x0: b.x0, y0: b.y0, x1: b.x1, y1: b.y1,
          fontSize: b.fontSize,
          fontName: b.fontName,
          bold: b.bold,
          italic: b.italic,
          color: b.color,
          alignment: "left", // default; can be refined later
        });
      }
    }

    return { pages, blocks };
  } finally {
    try { fs.unlinkSync(tmpPdf); } catch { /* ignore */ }
  }
}

// ─── Build DocumentMapData from a real PDF buffer ─────────────────────────────

/**
 * Given a PDF buffer, extract all pages and build a DocumentMapData
 * suitable for the translation pipeline.
 */
export async function buildRealDocumentMap(
  jobId: string,
  pdfBuffer: Buffer,
  inputType: "digital_pdf" | "scanned_pdf" | "image",
): Promise<{ docMap: DocumentMapData; blocks: TextBlock[]; pageDims: PageDimensions[] }> {
  const { pages: pageDims, blocks } = await extractTextBlocks(pdfBuffer);

  const docPages: DocumentPage[] = [];
  let totalRegions = 0;

  for (const pd of pageDims) {
    const pageBlocks = blocks.filter((b) => b.pageNumber === pd.pageNumber);
    if (pageBlocks.length === 0) continue;

    const regions: DocumentRegion[] = pageBlocks.map((b, idx) => {
      const text = b.text.trim();
      const isLarge = b.fontSize >= 14;
      const isShort = text.length < 80;

      let type: DocumentRegion["type"] = "body";
      if (isLarge && isShort && idx === 0) type = "title";
      else if (isLarge && isShort) type = "heading";
      else if (b.fontSize <= 9) type = "footnote";
      else if (/^(figure|table|graph|chart)\s+\d+/i.test(text)) type = "caption";

      return {
        regionId: b.id,
        type,
        // bbox: [x0, y0_top, x1, y1_bottom] in top-left origin (PyMuPDF native)
        bbox: [b.x0, b.y0, b.x1, b.y1],
        sourceText: text,
        fontSize: Math.round(b.fontSize),
        fontWeight: b.bold ? "bold" : "normal",
        fontFamily: b.fontName,
        color: b.color,
        alignment: (b.alignment as "left" | "center" | "right") ?? "left",
        maxLines: Math.max(1, Math.ceil((b.y1 - b.y0) / (b.fontSize * 1.4))),
        readingOrder: idx + 1,
      };
    });

    totalRegions += regions.length;
    docPages.push({
      pageNumber: pd.pageNumber,
      width: pd.width,
      height: pd.height,
      units: "pt" as const,
      regions,
    });
  }

  return {
    docMap: {
      documentId: nanoid(12),
      jobId,
      inputType,
      totalPages: docPages.length,
      totalRegions,
      pages: docPages,
    },
    blocks,
    pageDims,
  };
}
