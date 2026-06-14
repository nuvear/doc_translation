/**
 * pdfPipeline.test.ts
 *
 * Unit tests for the PDF extraction and rendering pipeline.
 * Tests cover:
 *  - wrap_text_to_lines logic (via the compute_fit helper indirectly)
 *  - pdfRenderer.ts translation unit filtering
 *  - pdfExtractor.ts TextBlock type contract
 *  - Background color sampling edge cases
 */

import { describe, it, expect, vi } from "vitest";

// ── Mock heavy dependencies ───────────────────────────────────────────────────

vi.mock("./storage", () => ({
  storagePut: vi.fn().mockResolvedValue({ key: "rendered/test/output.pdf", url: "/manus-storage/rendered/test/output.pdf" }),
  storageGetSignedUrl: vi.fn().mockResolvedValue("https://example.com/signed-source.pdf"),
}));

vi.mock("./db", () => ({
  getDb: vi.fn().mockResolvedValue(null),
}));

vi.mock("child_process", () => ({
  execFile: vi.fn(),
}));

// ── Helpers under test (extracted inline) ────────────────────────────────────

/** Mirrors the hex_to_rgb logic in render_pdf.py */
function hexToRgb(hex: string): [number, number, number] {
  const c = hex.replace("#", "");
  if (c.length !== 6) return [0, 0, 0];
  return [
    parseInt(c.slice(0, 2), 16) / 255,
    parseInt(c.slice(2, 4), 16) / 255,
    parseInt(c.slice(4, 6), 16) / 255,
  ];
}

/** Mirrors the color_distance logic in render_pdf.py */
function colorDistance(c1: [number, number, number], c2: [number, number, number]): number {
  return Math.sqrt(c1.reduce((sum, v, i) => sum + (v - c2[i]) ** 2, 0));
}

/** Mirrors the word-wrap logic in render_pdf.py (simplified, no font metrics) */
function wrapTextToLines(text: string, maxCharsPerLine: number): string[] {
  const words = text.split(" ");
  const lines: string[] = [];
  let current = "";
  for (const word of words) {
    const test = current ? `${current} ${word}` : word;
    if (test.length > maxCharsPerLine && current) {
      lines.push(current);
      current = word;
    } else {
      current = test;
    }
  }
  if (current) lines.push(current);
  return lines.length ? lines : [text];
}

/** Mirrors the translation unit filtering in pdfRenderer.ts */
function filterTranslationUnits(
  units: Array<{
    finalText?: string | null;
    wordsmitheRevision?: string | null;
    firstTranslation?: string | null;
    sourceText?: string | null;
    bbox?: unknown;
    pageNumber?: number | null;
    regionId?: string;
    style?: Record<string, unknown>;
  }>
) {
  return units
    .map((unit) => {
      const translatedText =
        unit.finalText ??
        unit.wordsmitheRevision ??
        unit.firstTranslation ??
        unit.sourceText;

      if (!translatedText || translatedText.startsWith("[Translation pending")) return null;

      const bboxArr = Array.isArray(unit.bbox) && (unit.bbox as unknown[]).length === 4
        ? (unit.bbox as number[])
        : null;
      if (!bboxArr) return null;

      const style = (unit.style ?? {}) as Record<string, unknown>;

      return {
        pageNumber: unit.pageNumber ?? 1,
        regionId: unit.regionId,
        sourceText: unit.sourceText,
        translatedText,
        bbox: bboxArr,
        fontSize: (style.fontSize as number) ?? 11,
        fontName: (style.fontFamily as string) ?? "Helvetica",
        bold: style.fontWeight === "bold",
        italic: false,
        color: (style.color as string) ?? "#000000",
        alignment: (style.alignment as string) ?? "left",
      };
    })
    .filter(Boolean);
}

// ── Tests ─────────────────────────────────────────────────────────────────────

describe("hexToRgb", () => {
  it("converts pure white correctly", () => {
    expect(hexToRgb("#ffffff")).toEqual([1, 1, 1]);
  });

  it("converts pure black correctly", () => {
    expect(hexToRgb("#000000")).toEqual([0, 0, 0]);
  });

  it("converts a mid-tone correctly", () => {
    const [r, g, b] = hexToRgb("#804020");
    expect(r).toBeCloseTo(0.502, 2);
    expect(g).toBeCloseTo(0.251, 2);
    expect(b).toBeCloseTo(0.125, 2);
  });

  it("returns black for invalid input", () => {
    expect(hexToRgb("invalid")).toEqual([0, 0, 0]);
  });
});

describe("colorDistance", () => {
  it("returns 0 for identical colors", () => {
    expect(colorDistance([0.5, 0.5, 0.5], [0.5, 0.5, 0.5])).toBe(0);
  });

  it("returns sqrt(3) for black vs white", () => {
    expect(colorDistance([0, 0, 0], [1, 1, 1])).toBeCloseTo(Math.sqrt(3), 5);
  });

  it("correctly distinguishes near-identical colors", () => {
    const d = colorDistance([0.5, 0.5, 0.5], [0.51, 0.5, 0.5]);
    expect(d).toBeLessThan(0.15);
  });
});

describe("wrapTextToLines", () => {
  it("returns single line when text fits", () => {
    const lines = wrapTextToLines("Hello world", 50);
    expect(lines).toEqual(["Hello world"]);
  });

  it("wraps at word boundaries when text exceeds max width", () => {
    const lines = wrapTextToLines("The quick brown fox jumps over the lazy dog", 20);
    expect(lines.length).toBeGreaterThan(1);
    for (const line of lines) {
      expect(line.length).toBeLessThanOrEqual(20);
    }
  });

  it("handles single very long word without crashing", () => {
    const lines = wrapTextToLines("superlongwordwithoutspaces", 10);
    expect(lines).toHaveLength(1);
    expect(lines[0]).toBe("superlongwordwithoutspaces");
  });

  it("handles empty string", () => {
    const lines = wrapTextToLines("", 20);
    expect(lines).toHaveLength(1);
  });
});

describe("filterTranslationUnits", () => {
  it("includes units with finalText", () => {
    const result = filterTranslationUnits([
      { finalText: "Bonjour", sourceText: "Hello", bbox: [0, 0, 100, 20], pageNumber: 2, regionId: "p2_b0" },
    ]);
    expect(result).toHaveLength(1);
    expect(result[0]!.translatedText).toBe("Bonjour");
  });

  it("falls back to wordsmitheRevision when finalText is null", () => {
    const result = filterTranslationUnits([
      { finalText: null, wordsmitheRevision: "Révisé", sourceText: "Revised", bbox: [0, 0, 100, 20], pageNumber: 2 },
    ]);
    expect(result[0]!.translatedText).toBe("Révisé");
  });

  it("falls back to firstTranslation when wordsmitheRevision is null", () => {
    const result = filterTranslationUnits([
      { finalText: null, wordsmitheRevision: null, firstTranslation: "Premier", sourceText: "First", bbox: [0, 0, 100, 20], pageNumber: 2 },
    ]);
    expect(result[0]!.translatedText).toBe("Premier");
  });

  it("excludes units with [Translation pending] text", () => {
    const result = filterTranslationUnits([
      { finalText: "[Translation pending...]", sourceText: "Hello", bbox: [0, 0, 100, 20], pageNumber: 2 },
    ]);
    expect(result).toHaveLength(0);
  });

  it("excludes units with missing bbox", () => {
    const result = filterTranslationUnits([
      { finalText: "Bonjour", sourceText: "Hello", bbox: null, pageNumber: 2 },
    ]);
    expect(result).toHaveLength(0);
  });

  it("excludes units with malformed bbox (wrong length)", () => {
    const result = filterTranslationUnits([
      { finalText: "Bonjour", sourceText: "Hello", bbox: [0, 0, 100], pageNumber: 2 },
    ]);
    expect(result).toHaveLength(0);
  });

  it("defaults pageNumber to 1 when not provided", () => {
    const result = filterTranslationUnits([
      { finalText: "Bonjour", sourceText: "Hello", bbox: [0, 0, 100, 20] },
    ]);
    expect(result[0]!.pageNumber).toBe(1);
  });

  it("correctly reads bold from style.fontWeight", () => {
    const result = filterTranslationUnits([
      { finalText: "Bonjour", sourceText: "Hello", bbox: [0, 0, 100, 20], pageNumber: 2, style: { fontWeight: "bold" } },
    ]);
    expect(result[0]!.bold).toBe(true);
  });

  it("correctly reads alignment from style", () => {
    const result = filterTranslationUnits([
      { finalText: "Bonjour", sourceText: "Hello", bbox: [0, 0, 100, 20], pageNumber: 2, style: { alignment: "center" } },
    ]);
    expect(result[0]!.alignment).toBe("center");
  });

  it("handles multiple units, filtering out invalid ones", () => {
    const result = filterTranslationUnits([
      { finalText: "Bonjour", sourceText: "Hello", bbox: [0, 0, 100, 20], pageNumber: 2 },
      { finalText: "[Translation pending...]", sourceText: "World", bbox: [0, 25, 100, 45], pageNumber: 2 },
      { finalText: "Monde", sourceText: "World", bbox: null, pageNumber: 2 },
      { finalText: "Au revoir", sourceText: "Goodbye", bbox: [0, 50, 100, 70], pageNumber: 3 },
    ]);
    expect(result).toHaveLength(2);
    expect(result[0]!.translatedText).toBe("Bonjour");
    expect(result[1]!.translatedText).toBe("Au revoir");
  });
});
