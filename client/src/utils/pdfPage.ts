import type { jsPDF } from "jspdf";

/** Shared look of the PDFs we give to schools: colours, page sizes, header, footer and text. */
export const FROM = {
  name: "CensorX",
  product: "CensorX for Schools",
  lines: ["team@censorx.in", "+91 98203 76923", "+91 84548 00911", "censorx.in"],
  footer: "team@censorx.in  |  WhatsApp: +91 98203 76923, +91 84548 00911  |  censorx.in",
};

// The portal's own colours (tailwind.config.js).
export const TEAL_DARK = "#0a4743";
export const TEAL = "#0f6b65";
export const TEAL_BRIGHT = "#32b2a9";
export const TEAL_LIGHT = "#f3faf9";
export const TEAL_PALE = "#a7d8d3";
export const BORDER = "#e5e7eb";
export const MUTED = "#6b7280";
export const TEXT = "#111827";
export const WHITE = "#ffffff";

export const PAGE_WIDTH = 595.28;
export const LEFT = 40;
export const WIDTH = 515;
export const RIGHT = LEFT + WIDTH;
/** Content stops here; the footer sits below it on every page. */
export const PAGE_BOTTOM = 782;
const FOOTER_TOP = 798;

export type Style = "normal" | "bold" | "italic";
export interface WriteOptions {
  size: number;
  style?: Style;
  color?: string;
  width?: number;
  align?: "left" | "right" | "center";
  spacing?: number;
  /** Line height as a multiple of the size. */
  leading?: number;
}

/** Text and line helpers for one PDF. */
export function createPen(doc: jsPDF) {
  function wrap(text: string, size: number, style: Style, width: number): string[] {
    doc.setFont("helvetica", style);
    doc.setFontSize(size);
    return doc.splitTextToSize(text, width);
  }

  /** Writes text (wrapped to `width` when given) with its top at `top`; returns the height used. */
  function write(text: string, x: number, top: number, options: WriteOptions) {
    const { size, style = "normal", color = TEXT, width, align = "left", spacing = 0, leading = 1.2 } = options;
    const lines = width ? wrap(text, size, style, width) : [text];
    doc.setFont("helvetica", style);
    doc.setFontSize(size);
    doc.setTextColor(color);
    lines.forEach((line, index) => {
      // Letter by letter: getTextWidth on a whole line counts kerning that the PDF does not draw.
      const lineWidth = [...line].reduce((sum, letter) => sum + doc.getTextWidth(letter), 0) + spacing * Math.max(0, line.length - 1);
      const startX = align === "right" ? x + (width ?? 0) - lineWidth : align === "center" ? x + ((width ?? 0) - lineWidth) / 2 : x;
      doc.text(line, startX, top + index * size * leading, { baseline: "top", charSpace: spacing });
    });
    return lines.length * size * leading;
  }

  const label = (text: string, x: number, top: number, color = TEAL) =>
    write(text.toUpperCase(), x, top, { size: 7.5, style: "bold", color, spacing: 0.9 });

  function rule(top: number, from = LEFT, to = RIGHT, color = BORDER, weight = 0.6) {
    doc.setDrawColor(color);
    doc.setLineWidth(weight);
    doc.line(from, top, to, top);
  }

  /** The full-width band at the top of a first page. */
  function header(title: string, subtitle: string, logo: string | null) {
    doc.setFillColor(TEAL_DARK);
    doc.rect(0, 0, PAGE_WIDTH, 94, "F");
    doc.setFillColor(TEAL_BRIGHT);
    doc.rect(0, 94, PAGE_WIDTH, 3, "F");
    if (logo) {
      doc.setFillColor("#041514");
      doc.roundedRect(LEFT, 23, 48, 48, 9, 9, "F");
      doc.addImage(logo, "PNG", LEFT + 4, 27, 40, 40, undefined, "FAST");
    }
    const brandX = LEFT + (logo ? 62 : 0);
    write(FROM.name, brandX, 29, { size: 20, style: "bold", color: WHITE });
    write("FOR SCHOOLS", brandX, 54, { size: 8.5, color: TEAL_PALE, spacing: 2 });
    write(title, LEFT, 29, { size: 20, style: "bold", color: WHITE, width: WIDTH, align: "right", spacing: 2 });
    write(subtitle, LEFT, 54, { size: 9, color: TEAL_PALE, width: WIDTH, align: "right" });
  }

  /** Contact line and page number on every page. Call once, when all pages are made. */
  function footers() {
    const pages = doc.getNumberOfPages();
    for (let page = 1; page <= pages; page++) {
      doc.setPage(page);
      rule(FOOTER_TOP);
      write(FROM.footer, LEFT, FOOTER_TOP + 9, { size: 8, color: MUTED });
      write(`Page ${page} of ${pages}`, LEFT, FOOTER_TOP + 9, { size: 8, color: MUTED, width: WIDTH, align: "right" });
    }
  }

  return { wrap, write, label, rule, header, footers };
}
