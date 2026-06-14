#!/usr/bin/env python3
"""
extract_pdf.py — Extract text blocks with bounding boxes from a PDF using PyMuPDF.

Usage: python3 extract_pdf.py <pdf_path>
Output: JSON to stdout with structure:
{
  "pages": [
    {
      "pageNumber": 1,
      "width": 595.0,
      "height": 842.0,
      "blocks": [
        {
          "id": "p1_b0",
          "text": "Hello world",
          "x0": 72.0, "y0": 100.0, "x1": 200.0, "y1": 120.0,
          "fontSize": 12.0,
          "fontName": "Helvetica-Bold",
          "bold": true,
          "italic": false,
          "color": "#1a1a1a",
          "lines": [
            {
              "text": "Hello world",
              "x0": 72.0, "y0": 100.0, "x1": 200.0, "y1": 120.0,
              "spans": [
                {
                  "text": "Hello world",
                  "x0": 72.0, "y0": 100.0, "x1": 200.0, "y1": 120.0,
                  "fontSize": 12.0,
                  "fontName": "Helvetica-Bold",
                  "bold": true,
                  "italic": false,
                  "color": "#1a1a1a"
                }
              ]
            }
          ]
        }
      ]
    }
  ]
}
"""

import sys
import json
import fitz  # PyMuPDF


def color_to_hex(color_int: int) -> str:
    """Convert PyMuPDF integer color to hex string."""
    if color_int is None:
        return "#000000"
    r = (color_int >> 16) & 0xFF
    g = (color_int >> 8) & 0xFF
    b = color_int & 0xFF
    return f"#{r:02x}{g:02x}{b:02x}"


def extract_pdf(pdf_path: str) -> dict:
    doc = fitz.open(pdf_path)
    result = {"pages": []}

    for page_num in range(len(doc)):
        page = doc[page_num]
        rect = page.rect
        page_data = {
            "pageNumber": page_num + 1,
            "width": rect.width,
            "height": rect.height,
            "blocks": []
        }

        # Use dict output for full detail including font info
        blocks = page.get_text("dict", flags=fitz.TEXT_PRESERVE_WHITESPACE)["blocks"]

        block_idx = 0
        for block in blocks:
            if block.get("type") != 0:  # skip image blocks
                continue

            block_lines = block.get("lines", [])
            if not block_lines:
                continue

            # Collect all text from block
            all_text = ""
            all_spans = []
            for line in block_lines:
                for span in line.get("spans", []):
                    text = span.get("text", "").strip()
                    if text:
                        all_text += (" " if all_text else "") + text
                        all_spans.append(span)

            if not all_text.strip():
                continue

            # Aggregate font info from spans (use most common/largest)
            if all_spans:
                # Use the span with largest font size as representative
                rep_span = max(all_spans, key=lambda s: s.get("size", 0))
                font_name = rep_span.get("font", "Helvetica")
                font_size = rep_span.get("size", 12.0)
                color_int = rep_span.get("color", 0)
                flags = rep_span.get("flags", 0)
                bold = bool(flags & 2**4) or "bold" in font_name.lower() or "black" in font_name.lower()
                italic = bool(flags & 2**1) or "italic" in font_name.lower() or "oblique" in font_name.lower()
                color_hex = color_to_hex(color_int)
            else:
                font_name = "Helvetica"
                font_size = 12.0
                color_hex = "#000000"
                bold = False
                italic = False

            # Block bounding box (top-left origin, y increases downward)
            bbox = block.get("bbox", [0, 0, 0, 0])
            x0, y0, x1, y1 = bbox

            # Build lines with spans for fine-grained rendering
            lines_data = []
            for line in block_lines:
                line_bbox = line.get("bbox", [0, 0, 0, 0])
                line_text = ""
                spans_data = []
                for span in line.get("spans", []):
                    span_text = span.get("text", "")
                    if not span_text.strip():
                        continue
                    line_text += span_text
                    span_bbox = span.get("bbox", [0, 0, 0, 0])
                    span_flags = span.get("flags", 0)
                    span_font = span.get("font", "Helvetica")
                    span_bold = bool(span_flags & 2**4) or "bold" in span_font.lower()
                    span_italic = bool(span_flags & 2**1) or "italic" in span_font.lower()
                    spans_data.append({
                        "text": span_text,
                        "x0": span_bbox[0], "y0": span_bbox[1],
                        "x1": span_bbox[2], "y1": span_bbox[3],
                        "fontSize": span.get("size", 12.0),
                        "fontName": span_font,
                        "bold": span_bold,
                        "italic": span_italic,
                        "color": color_to_hex(span.get("color", 0))
                    })
                if line_text.strip() and spans_data:
                    lines_data.append({
                        "text": line_text.strip(),
                        "x0": line_bbox[0], "y0": line_bbox[1],
                        "x1": line_bbox[2], "y1": line_bbox[3],
                        "spans": spans_data
                    })

            if not lines_data:
                continue

            page_data["blocks"].append({
                "id": f"p{page_num + 1}_b{block_idx}",
                "text": all_text.strip(),
                "x0": x0, "y0": y0, "x1": x1, "y1": y1,
                "fontSize": font_size,
                "fontName": font_name,
                "bold": bold,
                "italic": italic,
                "color": color_hex,
                "lines": lines_data
            })
            block_idx += 1

        result["pages"].append(page_data)

    doc.close()
    return result


if __name__ == "__main__":
    if len(sys.argv) < 2:
        print("Usage: python3 extract_pdf.py <pdf_path>", file=sys.stderr)
        sys.exit(1)

    data = extract_pdf(sys.argv[1])
    print(json.dumps(data, ensure_ascii=False))
