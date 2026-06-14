#!/usr/bin/env python3
"""
render_pdf.py — Format-preserving PDF translation renderer using PyMuPDF.

Strategy:
1. Load source PDF with PyMuPDF.
2. For each translation unit, use the exact bbox from extraction.
3. Sample background color by rendering the page to a pixmap and sampling the
   median pixel color inside the bbox (more robust than edge sampling).
4. Cover original text with a background-matched rectangle.
5. Redraw translated text at the same position, same font size, same text color.
6. Save the output PDF.

Usage:
  python3 render_pdf.py <source_pdf_path> <translations_json_path> <output_pdf_path> [target_language]

translations_json format:
[
  {
    "pageNumber": 2,
    "regionId": "p2_b0",
    "sourceText": "Hello world",
    "translatedText": "Bonjour le monde",
    "bbox": [x0, y0, x1, y1],   // top-left origin, y increases downward
    "fontSize": 12.0,
    "fontName": "Helvetica-Bold",
    "bold": true,
    "italic": false,
    "color": "#1a1a1a",
    "alignment": "left"
  }
]
"""

import sys
import json
import os
import statistics
import fitz  # PyMuPDF


# ─── Font resolution ──────────────────────────────────────────────────────────

FONTS_DIR = os.path.join(os.path.dirname(__file__), "fonts")
SYSTEM_FONT_DIRS = [
    "/usr/share/fonts/truetype/noto",
    "/usr/share/fonts/opentype/noto",
    "/usr/share/fonts/truetype/dejavu",
    "/usr/share/fonts/truetype/liberation",
]

# Cache loaded fonts to avoid repeated disk I/O
_font_cache: dict[str, tuple] = {}


def find_font_file(name: str) -> str | None:
    """Find a font file by partial name in known directories."""
    candidates = [FONTS_DIR] + SYSTEM_FONT_DIRS
    for d in candidates:
        if not os.path.isdir(d):
            continue
        for f in sorted(os.listdir(d)):
            if name.lower() in f.lower() and f.lower().endswith((".ttf", ".otf", ".ttc")):
                return os.path.join(d, f)
    return None


def get_font(bold: bool, is_japanese: bool) -> tuple:
    """
    Return (fitz.Font, font_path_or_None, registered_fontname_or_None) for the given style.

    For CJK fonts, PyMuPDF requires passing BOTH fontname (a short custom alias) AND
    fontfile to insert_text(). Using fontfile= alone silently falls back to single-byte
    glyph lookup and produces garbled output for multi-byte Unicode characters.

    Uses cache to avoid repeated disk reads.
    """
    cache_key = f"{'jp' if is_japanese else 'latin'}_{'bold' if bold else 'regular'}"
    if cache_key in _font_cache:
        return _font_cache[cache_key]

    font_path = None
    registered_name = None
    if is_japanese:
        # Prefer Regular for normal weight; Bold variant for bold
        candidates = (
            ["NotoSansCJK-Bold.ttc", "NotoSansCJKjp-Bold.otf"]
            if bold else
            ["NotoSansCJK-Regular.ttc", "NotoSansCJKjp-Regular.otf"]
        )
        for name in candidates:
            font_path = find_font_file(name)
            if font_path:
                break
        if not font_path:
            # Fallback: any CJK font available
            for d in ["/usr/share/fonts/opentype/noto"]:
                if os.path.isdir(d):
                    for f in sorted(os.listdir(d)):
                        if "CJK" in f and f.endswith((".ttc", ".otf")):
                            font_path = os.path.join(d, f)
                            break
        if font_path:
            # Short alias used as fontname= in insert_text() alongside fontfile=
            registered_name = "notojpb" if bold else "notojp"
    else:
        # Latin / French / other non-CJK
        search_names = (
            ["NotoSans-Bold.ttf", "NotoSans-SemiBold.ttf", "LiberationSans-Bold.ttf"]
            if bold else
            ["NotoSans-Regular.ttf", "NotoSans.ttf", "LiberationSans-Regular.ttf",
             "DejaVuSans.ttf"]
        )
        for name in search_names:
            font_path = find_font_file(name)
            if font_path:
                break

    if font_path:
        try:
            font = fitz.Font(fontfile=font_path)
            result = (font, font_path, registered_name)
            _font_cache[cache_key] = result
            return result
        except Exception as e:
            print(f"[warn] Could not load font {font_path}: {e}", file=sys.stderr)

    # Fallback to built-in Helvetica
    font = fitz.Font("helv")
    result = (font, None, None)
    _font_cache[cache_key] = result
    return result


# ─── Color helpers ────────────────────────────────────────────────────────────

def hex_to_rgb(hex_color: str) -> tuple[float, float, float]:
    """Convert hex color string to (r, g, b) in 0-1 range."""
    c = hex_color.lstrip("#")
    if len(c) != 6:
        return (0.0, 0.0, 0.0)
    return (
        int(c[0:2], 16) / 255.0,
        int(c[2:4], 16) / 255.0,
        int(c[4:6], 16) / 255.0,
    )


def color_distance(c1: tuple, c2: tuple) -> float:
    return sum((a - b) ** 2 for a, b in zip(c1, c2)) ** 0.5


# ─── Background color sampling ────────────────────────────────────────────────

# Page-level background cache: {page_idx: pixmap}
_page_pixmap_cache: dict[int, fitz.Pixmap] = {}


def get_page_pixmap(page: fitz.Page, page_idx: int) -> fitz.Pixmap:
    """Render page to pixmap at 1x scale (cached per page)."""
    if page_idx not in _page_pixmap_cache:
        mat = fitz.Matrix(1, 1)
        _page_pixmap_cache[page_idx] = page.get_pixmap(matrix=mat, colorspace=fitz.csRGB)
    return _page_pixmap_cache[page_idx]


def sample_background_color(
    page: fitz.Page,
    page_idx: int,
    bbox: fitz.Rect,
    text_color: tuple[float, float, float],
) -> tuple[float, float, float]:
    """
    Sample the background color at a text block's position.

    Strategy:
    1. Render the full page at 1x (cached).
    2. Sample a grid of pixels inside the bbox.
    3. Return the median color, excluding pixels that are too close to the text color.
    4. Falls back to white if sampling fails or all pixels match text color.
    """
    try:
        pix = get_page_pixmap(page, page_idx)
        pw, ph = pix.width, pix.height

        # Clamp bbox to page bounds
        x0 = max(int(bbox.x0), 0)
        y0 = max(int(bbox.y0), 0)
        x1 = min(int(bbox.x1), pw - 1)
        y1 = min(int(bbox.y1), ph - 1)

        if x1 <= x0 or y1 <= y0:
            return (1.0, 1.0, 1.0)

        # Sample a grid of up to 25 pixels inside the bbox
        sample_xs = [x0 + int((x1 - x0) * i / 4) for i in range(5)]
        sample_ys = [y0 + int((y1 - y0) * i / 4) for i in range(5)]

        colors: list[tuple[float, float, float]] = []
        for sy in sample_ys:
            for sx in sample_xs:
                sx = max(0, min(sx, pw - 1))
                sy = max(0, min(sy, ph - 1))
                pixel = pix.pixel(sx, sy)
                r, g, b = pixel[0] / 255.0, pixel[1] / 255.0, pixel[2] / 255.0
                # Skip pixels that are too close to the text color (they are text pixels)
                if color_distance((r, g, b), text_color) > 0.15:
                    colors.append((r, g, b))

        if not colors:
            # All sampled pixels look like text — try corners of the page
            corner_samples = [(0, 0), (pw - 1, 0), (0, ph - 1), (pw - 1, ph - 1)]
            for cx, cy in corner_samples:
                pixel = pix.pixel(cx, cy)
                r, g, b = pixel[0] / 255.0, pixel[1] / 255.0, pixel[2] / 255.0
                colors.append((r, g, b))

        if not colors:
            return (1.0, 1.0, 1.0)

        # Median of each channel
        med_r = statistics.median(c[0] for c in colors)
        med_g = statistics.median(c[1] for c in colors)
        med_b = statistics.median(c[2] for c in colors)
        return (med_r, med_g, med_b)

    except Exception as e:
        print(f"[warn] Background sampling failed: {e}", file=sys.stderr)
        return (1.0, 1.0, 1.0)


# ─── Text wrapping ────────────────────────────────────────────────────────────

def compute_fit(
    text: str,
    font: fitz.Font,
    font_size: float,
    rect_width: float,
    rect_height: float,
    line_height_ratio: float = 1.2,
) -> tuple:
    """
    Compute wrapped lines and the font size that best fits the text in the rect.
    Returns (lines, effective_font_size).
    """
    padding_x = 3.0
    padding_y = 2.0
    usable_w = rect_width - padding_x * 2
    usable_h = rect_height - padding_y * 2

    lines = wrap_text_to_lines(text, font, font_size, usable_w)
    line_h = font_size * line_height_ratio
    total_h = len(lines) * line_h

    if total_h <= usable_h:
        return lines, font_size

    # Shrink font size to fit — allow up to 35% reduction
    min_fs = max(font_size * 0.65, 4.0)
    fs = font_size - 0.5
    while fs >= min_fs:
        test_lines = wrap_text_to_lines(text, font, fs, usable_w)
        if len(test_lines) * (fs * line_height_ratio) <= usable_h:
            return test_lines, fs
        fs -= 0.5

    # Still overflowing — truncate to max lines
    max_lines = max(1, int(usable_h / (min_fs * line_height_ratio)))
    truncated = lines[:max_lines]
    if truncated and len(truncated[-1]) > 3:
        truncated[-1] = truncated[-1][:-3] + "\u2026"
    return truncated, min_fs


def wrap_text_to_lines(
    text: str,
    font: fitz.Font,
    font_size: float,
    max_width: float,
) -> list[str]:
    """Wrap text into lines fitting within max_width."""
    has_cjk = any('\u3000' <= c <= '\u9fff' or '\uf900' <= c <= '\ufaff' for c in text)

    if has_cjk:
        lines: list[str] = []
        current = ""
        for char in text:
            test = current + char
            try:
                w = font.text_length(test, font_size)
                if w > max_width and current:
                    lines.append(current)
                    current = char
                else:
                    current = test
            except Exception:
                current = test
        if current:
            lines.append(current)
        return lines or [text]

    # Latin: word wrap
    words = text.split()
    lines = []
    current = ""
    for word in words:
        test = f"{current} {word}" if current else word
        try:
            w = font.text_length(test, font_size)
            if w > max_width and current:
                lines.append(current)
                current = word
            else:
                current = test
        except Exception:
            current = test
    if current:
        lines.append(current)
    return lines or [text]


# ─── Main renderer ────────────────────────────────────────────────────────────

def render_translated_pdf(
    source_pdf_path: str,
    translations: list,
    output_pdf_path: str,
    target_language: str = "French",
) -> None:
    """
    Render a translated PDF preserving original visual appearance.
    """
    is_japanese = "japanese" in target_language.lower() or target_language.lower() == "ja"

    doc = fitz.open(source_pdf_path)

    # Group translations by page
    by_page: dict[int, list] = {}
    for t in translations:
        pn = int(t.get("pageNumber", 1))
        by_page.setdefault(pn, []).append(t)

    total_rendered = 0
    total_skipped = 0

    for page_idx in range(len(doc)):
        page_num = page_idx + 1
        if page_num not in by_page:
            continue

        page = doc[page_idx]
        page_units = by_page[page_num]

        # Clear page pixmap cache for this page before rendering
        _page_pixmap_cache.pop(page_idx, None)

        for unit in page_units:
            translated_text = unit.get("translatedText", "").strip()
            if not translated_text or translated_text.startswith("[Translation pending"):
                total_skipped += 1
                continue

            # Skip units where translation == source (untranslated)
            source_text = unit.get("sourceText", "").strip()
            if translated_text == source_text:
                total_skipped += 1
                continue

            bbox_arr = unit.get("bbox")
            if not bbox_arr or len(bbox_arr) < 4:
                total_skipped += 1
                continue

            x0, y0, x1, y1 = (float(v) for v in bbox_arr[:4])
            rect = fitz.Rect(x0, y0, x1, y1)

            if rect.is_empty or rect.width < 2 or rect.height < 2:
                total_skipped += 1
                continue

            # Parse text color
            color_hex = unit.get("color", "#000000")
            text_r, text_g, text_b = hex_to_rgb(color_hex)

            # Sample background color using full-page pixmap
            bg_r, bg_g, bg_b = sample_background_color(
                page, page_idx, rect, (text_r, text_g, text_b)
            )

            # Get font
            font_size = float(unit.get("fontSize", 11.0))
            font_size = max(min(font_size, 72.0), 4.0)
            is_bold = bool(unit.get("bold", False))

            font, font_path, registered_name = get_font(is_bold, is_japanese)

            rect_width = x1 - x0
            rect_height = y1 - y0

            # Cover original text with background-matched rectangle
            # Add 1pt padding on all sides to fully cover any anti-aliased edges
            cover_rect = fitz.Rect(x0 - 1, y0 - 1, x1 + 1, y1 + 1)
            page.draw_rect(cover_rect, color=None, fill=(bg_r, bg_g, bg_b), overlay=True)

            # Compute best-fit lines and font size using tighter 1.2 line-height
            line_height_ratio = 1.2
            lines, font_size = compute_fit(
                translated_text, font, font_size, rect_width, rect_height, line_height_ratio
            )
            line_height = font_size * line_height_ratio
            padding_x = 3.0
            padding_y = 2.0
            usable_w = rect_width - padding_x * 2

            # Draw text lines
            alignment = unit.get("alignment", "left")
            # Start y at top of rect + padding + one line height (baseline)
            current_y = y0 + padding_y + font_size

            for line in lines:
                if current_y > y1 + 2:
                    break

                # Calculate x position based on alignment
                try:
                    line_width = font.text_length(line, font_size)
                except Exception:
                    line_width = len(line) * font_size * 0.6

                if alignment == "center":
                    text_x = x0 + padding_x + (usable_w - line_width) / 2
                elif alignment == "right":
                    text_x = x0 + rect_width - padding_x - line_width
                else:
                    text_x = x0 + padding_x

                text_x = max(text_x, x0)

                try:
                    if font_path and registered_name:
                        # CJK fonts: MUST pass both fontname (short alias) AND fontfile.
                        # Using fontfile= alone causes single-byte glyph lookup and
                        # produces garbled output for multi-byte Unicode characters.
                        page.insert_text(
                            fitz.Point(text_x, current_y),
                            line,
                            fontname=registered_name,
                            fontfile=font_path,
                            fontsize=font_size,
                            color=(text_r, text_g, text_b),
                            overlay=True,
                        )
                    elif font_path:
                        # Latin fonts: fontfile= alone works correctly
                        page.insert_text(
                            fitz.Point(text_x, current_y),
                            line,
                            fontfile=font_path,
                            fontsize=font_size,
                            color=(text_r, text_g, text_b),
                            overlay=True,
                        )
                    else:
                        page.insert_text(
                            fitz.Point(text_x, current_y),
                            line,
                            fontname="helv",
                            fontsize=font_size,
                            color=(text_r, text_g, text_b),
                            overlay=True,
                        )
                except Exception as e:
                    print(f"[warn] insert_text failed on page {page_num}: {e}", file=sys.stderr)

                current_y += line_height

            total_rendered += 1

        # Clear page pixmap cache after processing to free memory
        _page_pixmap_cache.pop(page_idx, None)

    print(
        f"[info] Rendered {total_rendered} units, skipped {total_skipped} units",
        file=sys.stderr,
    )
    doc.save(output_pdf_path, garbage=4, deflate=True)
    doc.close()
    print(f"[info] Output saved to: {output_pdf_path}", file=sys.stderr)


if __name__ == "__main__":
    if len(sys.argv) < 4:
        print(
            "Usage: python3 render_pdf.py <source_pdf> <translations_json> <output_pdf> [target_language]",
            file=sys.stderr,
        )
        sys.exit(1)

    source_path = sys.argv[1]
    translations_path = sys.argv[2]
    output_path = sys.argv[3]
    lang = sys.argv[4] if len(sys.argv) > 4 else "French"

    with open(translations_path, "r", encoding="utf-8") as f:
        translations_data = json.load(f)

    render_translated_pdf(source_path, translations_data, output_path, lang)
