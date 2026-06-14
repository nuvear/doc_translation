/**
 * pdfRenderer.ts — Format-Preserving PDF Translation Renderer
 *
 * Delegates the actual rendering to render_pdf.py (PyMuPDF-based) via subprocess.
 * PyMuPDF provides:
 *  - Accurate background color sampling at each text block's position
 *  - Proper font embedding (Noto Sans for French, Noto Sans CJK for Japanese)
 *  - In-place text replacement preserving all visual properties
 *
 * Flow:
 *  1. Fetch source PDF bytes from S3.
 *  2. Load translation units from DB.
 *  3. Write source PDF + translations JSON to temp files.
 *  4. Call render_pdf.py to produce the output PDF.
 *  5. Upload output PDF to S3 and store the key in the DB.
 *
 * Known limitation:
 *  Pages where all content is embedded as raster images (e.g. a cover page
 *  that is a single full-page JPEG) contain zero selectable text blocks and
 *  therefore cannot be translated by this overlay approach.  Those pages are
 *  passed through unchanged in the output PDF.
 */

import { execFile } from "child_process";
import * as path from "path";
import * as fs from "fs";
import * as os from "os";
import { nanoid } from "nanoid";
import { storagePut, storageGetSignedUrl } from "./storage";
import { getDb } from "./db";
import { translationUnits, transcreationJobs } from "../drizzle/schema";
import { eq } from "drizzle-orm";

// ─── Python subprocess ────────────────────────────────────────────────────────

const SCRIPT_DIR = path.join(process.cwd(), "server");
const RENDER_SCRIPT = path.join(SCRIPT_DIR, "render_pdf.py");

function runPython(scriptPath: string, args: string[]): Promise<{ stderr: string }> {
  return new Promise((resolve, reject) => {
    execFile(
      "python3",
      [scriptPath, ...args],
      { maxBuffer: 100 * 1024 * 1024, timeout: 180_000 },
      (err, _stdout, stderr) => {
        if (err) {
          reject(new Error(`render_pdf.py failed: ${err.message}\nstderr: ${stderr}`));
          return;
        }
        resolve({ stderr });
      },
    );
  });
}

// ─── Helpers ──────────────────────────────────────────────────────────────────

/** Fetch raw bytes from S3 via presigned URL */
async function fetchFileBytes(key: string): Promise<Buffer> {
  const signedUrl = await storageGetSignedUrl(key);
  const resp = await fetch(signedUrl);
  if (!resp.ok) throw new Error(`Failed to fetch source file (${resp.status}): ${key}`);
  return Buffer.from(await resp.arrayBuffer());
}

// ─── Main renderer ────────────────────────────────────────────────────────────

/**
 * Render translated PDF for a given job.
 * Preserves original colors, typography, and layout via PyMuPDF.
 * Returns { key, url } of the uploaded output file.
 */
export async function renderTranslatedPdf(
  jobId: string,
  sourceFileKey: string,
): Promise<{ key: string; url: string }> {
  // 1. Load translation units from DB
  const db = await getDb();
  if (!db) throw new Error("Database not available");

  const units = await db
    .select()
    .from(translationUnits)
    .where(eq(translationUnits.jobId, jobId));

  if (units.length === 0) {
    throw new Error(`No translation units found for job ${jobId}`);
  }

  // Get target language
  const jobRows = await db
    .select({ targetLanguage: transcreationJobs.targetLanguage })
    .from(transcreationJobs)
    .where(eq(transcreationJobs.id, jobId));
  const targetLanguage = jobRows[0]?.targetLanguage ?? "French";

  // 2. Fetch source PDF bytes
  const sourceBytes = await fetchFileBytes(sourceFileKey);

  // 3. Build translations JSON for the Python renderer
  const translations = units
    .map((unit) => {
      const translatedText =
        unit.finalText ??
        unit.wordsmitheRevision ??
        unit.firstTranslation ??
        unit.sourceText;

      if (!translatedText || translatedText.startsWith("[Translation pending")) return null;

      const bboxArr = Array.isArray(unit.bbox) && unit.bbox.length === 4
        ? (unit.bbox as number[])
        : null;
      if (!bboxArr) return null;

      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const style = (unit.style ?? {}) as Record<string, any>;

      return {
        pageNumber: unit.pageNumber ?? 1,
        regionId: unit.regionId,
        sourceText: unit.sourceText,
        translatedText,
        bbox: bboxArr,
        fontSize: style.fontSize ?? 11,
        fontName: style.fontFamily ?? "Helvetica",
        bold: style.fontWeight === "bold",
        italic: false,
        color: style.color ?? "#000000",
        alignment: style.alignment ?? "left",
      };
    })
    .filter(Boolean);

  if (translations.length === 0) {
    throw new Error(`No renderable translation units for job ${jobId}`);
  }

  // 4. Write temp files
  const tmpDir = os.tmpdir();
  const tmpId = nanoid(8);
  const tmpSourcePdf = path.join(tmpDir, `source_${tmpId}.pdf`);
  const tmpTranslationsJson = path.join(tmpDir, `translations_${tmpId}.json`);
  const tmpOutputPdf = path.join(tmpDir, `output_${tmpId}.pdf`);

  try {
    fs.writeFileSync(tmpSourcePdf, sourceBytes);
    fs.writeFileSync(tmpTranslationsJson, JSON.stringify(translations, null, 2), "utf-8");

    // 5. Run Python renderer
    const { stderr: renderLog } = await runPython(RENDER_SCRIPT, [
      tmpSourcePdf,
      tmpTranslationsJson,
      tmpOutputPdf,
      targetLanguage,
    ]);

    // Log renderer diagnostics (skipped units, etc.)
    if (renderLog) {
      for (const line of renderLog.split("\n").filter(Boolean)) {
        console.log(`[render_pdf.py] ${line}`);
      }
    }

    if (!fs.existsSync(tmpOutputPdf)) {
      throw new Error("render_pdf.py did not produce output file");
    }

    const outputStats = fs.statSync(tmpOutputPdf);
    if (outputStats.size < 1024) {
      throw new Error(`render_pdf.py produced suspiciously small output (${outputStats.size} bytes)`);
    }

    // 6. Upload output PDF to S3
    const outputBytes = fs.readFileSync(tmpOutputPdf);
    const outputKey = `rendered/${jobId}/output.pdf`;
    const { key, url } = await storagePut(outputKey, outputBytes, "application/pdf");

    return { key, url };
  } finally {
    // Clean up temp files
    for (const f of [tmpSourcePdf, tmpTranslationsJson, tmpOutputPdf]) {
      try { fs.unlinkSync(f); } catch { /* ignore */ }
    }
  }
}
