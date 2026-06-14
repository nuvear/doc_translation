/**
 * Real PDF Renderer
 *
 * Reads the original uploaded PDF from S3, overlays translated text from the
 * translation_units table onto each page using pdf-lib, and uploads the result
 * back to S3. Returns the storage key and URL of the rendered output.
 *
 * Strategy:
 *  1. Fetch the source PDF bytes via the Forge presign/get endpoint.
 *  2. Load with pdf-lib and register fontkit for Unicode support.
 *  3. For each page, draw a white rectangle over each translated region's bbox,
 *     then draw the translated text in the same position using the Helvetica
 *     built-in font (pdf-lib ships it; no external font file needed).
 *  4. Upload the modified PDF bytes to S3 and return the key/url.
 */

import { PDFDocument, StandardFonts, rgb, PDFFont } from "pdf-lib";
import fontkit from "@pdf-lib/fontkit";
import { storagePut, storageGetSignedUrl } from "./storage";
import { getDb } from "./db";
import { translationUnits } from "../drizzle/schema";
import { eq } from "drizzle-orm";

interface BBox {
  x?: number;
  y?: number;
  width?: number;
  height?: number;
  // Alternative: [x1, y1, x2, y2]
  0?: number;
  1?: number;
  2?: number;
  3?: number;
}

interface StyleInfo {
  fontSize?: number;
  fontWeight?: string;
  alignment?: string;
}

/** Fetch raw bytes from a presigned S3 URL */
async function fetchFileBytes(key: string): Promise<Uint8Array> {
  const signedUrl = await storageGetSignedUrl(key);
  const resp = await fetch(signedUrl);
  if (!resp.ok) {
    throw new Error(`Failed to fetch source file (${resp.status}): ${key}`);
  }
  const buf = await resp.arrayBuffer();
  return new Uint8Array(buf);
}

/** Wrap text into lines that fit within maxWidth characters (rough estimate) */
function wrapText(text: string, maxCharsPerLine: number): string[] {
  const words = text.split(" ");
  const lines: string[] = [];
  let current = "";
  for (const word of words) {
    if ((current + " " + word).trim().length <= maxCharsPerLine) {
      current = (current + " " + word).trim();
    } else {
      if (current) lines.push(current);
      current = word;
    }
  }
  if (current) lines.push(current);
  return lines.length > 0 ? lines : [text];
}

/**
 * Render translated PDF for a given job.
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

  // 2. Fetch source PDF bytes
  const sourceBytes = await fetchFileBytes(sourceFileKey);

  // 3. Load PDF with pdf-lib
  const pdfDoc = await PDFDocument.load(sourceBytes, { ignoreEncryption: true });
  pdfDoc.registerFontkit(fontkit);

  const pages = pdfDoc.getPages();

  // Embed fonts (bold + regular Helvetica)
  const regularFont: PDFFont = await pdfDoc.embedFont(StandardFonts.Helvetica);
  const boldFont: PDFFont = await pdfDoc.embedFont(StandardFonts.HelveticaBold);

  // 4. For each translation unit, overlay translated text
  for (const unit of units) {
    const pageIndex = (unit.pageNumber ?? 1) - 1;
    if (pageIndex < 0 || pageIndex >= pages.length) continue;

    const page = pages[pageIndex];
    const { height: pageHeight } = page.getSize();

    // Parse bbox — stored as [x1, y1, x2, y2] in PDF points (origin top-left)
    let bboxArr: number[] | null = null;
    if (Array.isArray(unit.bbox) && unit.bbox.length === 4) {
      bboxArr = unit.bbox as number[];
    } else if (unit.bbox && typeof unit.bbox === "object") {
      const b = unit.bbox as Record<string, number>;
      if ("x" in b && "y" in b && "width" in b && "height" in b) {
        bboxArr = [b.x, b.y, b.x + b.width, b.y + b.height];
      }
    }

    if (!bboxArr) continue;

    const [x1, y1Top, x2, y2Top] = bboxArr;
    const rectWidth = x2 - x1;
    const rectHeight = y2Top - y1Top;

    if (rectWidth <= 0 || rectHeight <= 0) continue;

    // Convert from top-left origin (PDF coordinates) to bottom-left origin (pdf-lib)
    const pdfY = pageHeight - y2Top; // bottom of the rectangle in pdf-lib coords

    // Parse style
    const style = (unit.style ?? {}) as StyleInfo;
    const fontSize = Math.min(Math.max(style.fontSize ?? 11, 7), 20);
    const isBold = style.fontWeight === "bold";
    const font = isBold ? boldFont : regularFont;

    const translatedText = unit.finalText ?? unit.firstTranslation ?? unit.sourceText;
    if (!translatedText) continue;

    // Draw white cover rectangle over the original text region
    page.drawRectangle({
      x: x1,
      y: pdfY,
      width: rectWidth,
      height: rectHeight,
      color: rgb(1, 1, 1),
      opacity: 1,
    });

    // Estimate chars per line based on bbox width and font size
    const charWidth = fontSize * 0.55;
    const maxChars = Math.max(Math.floor(rectWidth / charWidth), 10);
    const lines = wrapText(translatedText, maxChars);

    const lineHeight = fontSize * 1.3;
    const totalTextHeight = lines.length * lineHeight;

    // Start drawing from top of the rectangle, with a small top padding
    let textY = pdfY + rectHeight - fontSize - 2;

    for (const line of lines) {
      if (textY < pdfY) break; // Don't overflow below the box

      let textX = x1 + 2;
      if (style.alignment === "center") {
        const lineWidth = font.widthOfTextAtSize(line, fontSize);
        textX = x1 + (rectWidth - lineWidth) / 2;
      } else if (style.alignment === "right") {
        const lineWidth = font.widthOfTextAtSize(line, fontSize);
        textX = x1 + rectWidth - lineWidth - 2;
      }

      page.drawText(line, {
        x: Math.max(textX, x1),
        y: textY,
        size: fontSize,
        font,
        color: rgb(0, 0, 0),
        maxWidth: rectWidth - 4,
      });

      textY -= lineHeight;
    }
  }

  // 5. Serialize the modified PDF
  const outputBytes = await pdfDoc.save();

  // 6. Upload to S3
  const outputKey = `rendered/${jobId}/output.pdf`;
  const { key, url } = await storagePut(outputKey, Buffer.from(outputBytes), "application/pdf");

  return { key, url };
}
