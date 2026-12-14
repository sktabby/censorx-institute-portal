import { jsPDF } from "jspdf";
import { PLAN_LABEL, amountInWords, money, monthsText, pdfText, prettyDate, quotationAmounts, type QuotationForm } from "./quotation";
import { FROM, LEFT, MUTED, PAGE_BOTTOM, RIGHT, TEAL, TEAL_LIGHT, WHITE, WIDTH, createPen, type WriteOptions } from "./pdfPage";
import { drawSchoolDocument } from "./schoolDocument";

/** The portal's pale teal, a shade stronger than TEAL_LIGHT so the discount line is noticed. */
const DISCOUNT_FILL = "#dff3f0";

/** Makes the quotation as an A4 PDF, entirely in the browser. `logo` is a PNG data URL. */
export function renderQuotationPdf(form: QuotationForm, logo: string | null): Blob {
  const doc = new jsPDF({ unit: "pt", format: "a4", compress: true });
  const amounts = quotationAmounts(form);
  const number = pdfText(form.number);
  doc.setProperties({ title: `Quotation ${number}`, author: FROM.name, subject: `${FROM.product} quotation` });

  const { wrap, write, label, rule, header, footers } = createPen(doc);
  let y = 0;

  function ensureSpace(needed: number) {
    if (y + needed > PAGE_BOTTOM) {
      doc.addPage();
      y = 44;
    }
  }

  // ---- Header: full-width band -----------------------------------------------
  header("QUOTATION", number, logo);
  y = 122;

  // ---- Who it is for, who it is from, and the key details -----------------------
  const block = (title: string, name: string, lines: string[], x: number, width: number) => {
    let top = y;
    label(title, x, top);
    top += 15;
    top += write(name, x, top, { size: 12, style: "bold", width }) + 3;
    lines.forEach((line) => {
      top += write(line, x, top, { size: 9, color: MUTED, width, leading: 1.25 }) + 1.5;
    });
    return top;
  };
  const schoolLines = [
    form.contactName.trim() && `Attn: ${pdfText(form.contactName)}`,
    pdfText(form.address),
    pdfText(form.contactPhone),
    pdfText(form.contactEmail),
  ].filter(Boolean) as string[];
  const schoolBottom = block("Prepared for", pdfText(form.schoolName), schoolLines, LEFT, 190);
  const fromBottom = block("Prepared by", FROM.name, FROM.lines, LEFT + 210, 110);

  const detailsX = LEFT + 345;
  const detailsWidth = RIGHT - detailsX;
  const details: Array<[string, string]> = [
    ["Date", prettyDate(form.date)],
    ["Plan", form.plan === "CUSTOM" ? monthsText(amounts.months) : PLAN_LABEL[form.plan]],
    ["Codes", amounts.codes.toLocaleString("en-IN")],
  ];
  doc.setFillColor(TEAL_LIGHT);
  doc.roundedRect(detailsX, y - 8, detailsWidth, details.length * 17 + 15, 6, 6, "F");
  details.forEach(([title, value], index) => {
    const top = y + 2 + index * 17;
    write(title, detailsX + 12, top, { size: 9, color: MUTED });
    write(value, detailsX + 12, top, { size: 9, style: "bold", width: detailsWidth - 24, align: "right" });
  });
  y = Math.max(schoolBottom, fromBottom, y + details.length * 17 + 7) + 22;

  // ---- Price table ------------------------------------------------------------------
  const columns: Array<{ title: string; width: number; align: "left" | "right" }> = [
    { title: "Description", width: 203, align: "left" },
    { title: "Codes", width: 62, align: "right" },
    { title: "Price / month", width: 85, align: "right" },
    { title: "Months", width: 60, align: "right" },
    { title: "Amount (INR)", width: 105, align: "right" },
  ];
  const row = (cells: string[], top: number, options: WriteOptions) => {
    let x = LEFT;
    columns.forEach((column, index) => {
      write(cells[index], x + 10, top, { ...options, width: column.width - 20, align: column.align });
      x += column.width;
    });
  };
  doc.setFillColor(TEAL);
  doc.rect(LEFT, y, WIDTH, 25, "F");
  row(columns.map((column) => column.title), y + 8.5, { size: 8.5, style: "bold", color: WHITE });
  y += 25;
  row(
    [FROM.product, amounts.codes.toLocaleString("en-IN"), money(amounts.rate), String(amounts.months), money(amounts.gross)],
    y + 11,
    { size: 9.5 }
  );
  write("Activation codes, one per student. Price is per code.", LEFT + 10, y + 25, { size: 8, color: MUTED });
  y += 44;
  rule(y, LEFT, RIGHT, TEAL, 0.8);
  y += 14;

  // ---- Totals (right) and amount in words (left) ---------------------------------------
  const totalsX = RIGHT - 285;
  const wordsTop = y;
  const wordsWidth = totalsX - LEFT - 24;
  label("Amount in words", LEFT, wordsTop);
  const wordsHeight = 13 + write(amountInWords(amounts.total), LEFT, wordsTop + 13, { size: 9.5, width: wordsWidth, leading: 1.35 });
  const firstPage = doc.getNumberOfPages();

  const lines: Array<[string, string]> = [["Subtotal", money(amounts.gross)]];
  amounts.discounts.forEach((item) => lines.push([`${pdfText(item.name)} (${item.percent}%)`, `- ${money(item.amount)}`]));
  if (amounts.discounts.length > 1) lines.push([`Total discount (${amounts.discountPercent}%)`, `- ${money(amounts.discount)}`]);
  lines.forEach(([title, value], index) => {
    ensureSpace(34);
    // The last discount line (the total discount, or the only one) stands out.
    if (amounts.discount > 0 && index === lines.length - 1) {
      const height = wrap(title, 10, "bold", 165).length * 12;
      doc.setFillColor(DISCOUNT_FILL);
      doc.roundedRect(totalsX, y - 1, 285, height + 12, 4, 4, "F");
      write(title, totalsX + 10, y + 6, { size: 10, style: "bold", color: TEAL, width: 165 });
      write(value, totalsX + 165, y + 6, { size: 10, style: "bold", color: TEAL, width: 110, align: "right" });
      y += height + 19;
      return;
    }
    const height = write(title, totalsX + 10, y, { size: 9.5, color: MUTED, width: 165 });
    write(value, totalsX + 165, y, { size: 9.5, width: 110, align: "right" });
    y += height + 6;
  });

  ensureSpace(58);
  y += 3;
  // A thin line above and a double line below, the way totals are ruled in accounts.
  rule(y, totalsX + 10, RIGHT - 10, TEAL, 0.8);
  write("Estimated total", totalsX + 10, y + 10, { size: 10.5, style: "bold" });
  write(`INR ${money(amounts.total)}`, totalsX + 100, y + 10, { size: 10.5, style: "bold", width: 175, align: "right" });
  rule(y + 28, totalsX + 10, RIGHT - 10, TEAL, 0.8);
  rule(y + 30.5, totalsX + 10, RIGHT - 10, TEAL, 0.8);
  y += 37;
  const exact = Math.abs(amounts.effectiveRate * amounts.codes * amounts.months - amounts.total) < 0.005;
  write(`${exact ? "" : "About "}INR ${money(amounts.effectiveRate)} per code per month`, totalsX, y, {
    size: 8.5,
    color: MUTED,
    width: 275,
    align: "right",
  });
  y += 12;
  if (doc.getNumberOfPages() === firstPage) y = Math.max(y, wordsTop + wordsHeight);
  y += 18;

  // ---- Notes and terms --------------------------------------------------------------------
  /** One paragraph. "1. text" and "- text" keep their wrapped lines lined up under the text. */
  function paragraph(text: string) {
    const match = /^(\d{1,2}[.)]|-)\s+(.*)$/.exec(text.trim());
    const indent = match ? 16 : 0;
    const wrapped = wrap(match ? match[2] : text.trim() || " ", 9, "normal", WIDTH - indent);
    wrapped.forEach((line, index) => {
      ensureSpace(13);
      if (match && index === 0) write(match[1], LEFT, y, { size: 9, color: TEAL, style: "bold" });
      write(line, LEFT + indent, y, { size: 9 });
      y += 12;
    });
    y += 2.5;
  }
  function section(title: string, paragraphs: string[]) {
    ensureSpace(44);
    label(title, LEFT, y);
    y += 11;
    rule(y);
    y += 8;
    paragraphs.forEach(paragraph);
    y += 10;
  }

  const notes = pdfText(form.notes);
  if (notes) section("Notes", notes.split("\n"));
  section("Terms", [
    "- This is an estimate, not a bill or invoice. A bill is given after the school confirms the order.",
    "- The final amount depends on the number of codes and the plan confirmed by the school.",
  ]);

  // ---- CensorX for Schools, after the quotation ---------------------------------------------
  if (form.schoolDocument) {
    doc.addPage();
    drawSchoolDocument(doc, logo);
  }

  footers();
  return doc.output("blob");
}
