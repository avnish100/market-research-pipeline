/**
 * Minimal, dependency-free PDF writer for the synthetic sample reports: Helvetica text (WinAnsi encoding so €, £,
 * dashes and bullets survive text extraction), word wrap, automatic page breaks, footers and simple tables.
 */
export type Block =
  | { kind: "kicker" | "title" | "subtitle" | "notice" | "heading" | "para" | "bullet"; text: string }
  | { kind: "table"; columns: number[]; header: string[]; rows: string[][] };

const PAGE_W = 595, PAGE_H = 842, MARGIN = 50, BOTTOM = 70;
const GREEN = "0.06 0.27 0.21 rg", INK = "0.12 0.14 0.13 rg", MUTED = "0.38 0.42 0.40 rg";
const styles = {
  kicker: { size: 7.5, bold: true, color: GREEN, before: 0, after: 6 },
  title: { size: 18, bold: true, color: INK, before: 0, after: 4 },
  subtitle: { size: 10.5, bold: false, color: MUTED, before: 0, after: 10 },
  notice: { size: 8, bold: false, color: MUTED, before: 0, after: 10 },
  heading: { size: 12, bold: true, color: GREEN, before: 8, after: 4 },
  para: { size: 9.5, bold: false, color: INK, before: 0, after: 6 },
  bullet: { size: 9.5, bold: false, color: INK, before: 0, after: 4 },
};

// Windows-1252 bytes for the non-Latin-1 characters the reports use.
const winAnsi: Record<string, number> = { "€": 0x80, "‚": 0x82, "…": 0x85, "‘": 0x91, "’": 0x92, "“": 0x93, "”": 0x94, "•": 0x95, "–": 0x96, "—": 0x97 };

function pdfString(text: string): string {
  let out = "(";
  for (const ch of text) {
    const code = winAnsi[ch] ?? (ch.charCodeAt(0) < 256 ? ch.charCodeAt(0) : 0x3f);
    if (ch === "(" || ch === ")" || ch === "\\") out += "\\" + ch;
    else if (code < 32 || code > 126) out += "\\" + code.toString(8).padStart(3, "0");
    else out += String.fromCharCode(code);
  }
  return out + ")";
}

function wrap(text: string, size: number, bold: boolean, width: number): string[] {
  const perChar = size * (bold ? 0.56 : 0.51), max = Math.floor(width / perChar);
  const lines: string[] = []; let line = "";
  for (const word of text.split(/\s+/)) {
    if (line && (line + " " + word).length > max) { lines.push(line); line = word; }
    else line = line ? `${line} ${word}` : word;
  }
  if (line) lines.push(line);
  return lines;
}

export function renderPdf(blocks: Block[], footer: string): Buffer {
  const pages: string[][] = [[]];
  let y = PAGE_H - MARGIN;
  const ops = () => pages[pages.length - 1];
  const ensure = (height: number) => { if (y - height < BOTTOM) { pages.push([]); y = PAGE_H - MARGIN; } };
  const text = (x: number, size: number, bold: boolean, color: string, value: string) =>
    ops().push(`BT ${color} /${bold ? "F2" : "F1"} ${size} Tf ${x.toFixed(1)} ${y.toFixed(1)} Td ${pdfString(value)} Tj ET`);

  for (const block of blocks) {
    if (block.kind === "table") {
      const size = 8.5, lead = size * 1.55, xs = block.columns.map(c => MARGIN + c);
      const row = (cells: string[], bold: boolean) => { ensure(lead); y -= lead; cells.forEach((cell, i) => text(xs[i], size, bold, bold ? GREEN : INK, cell)); };
      y -= 2; row(block.header, true);
      ops().push(`0.8 0.84 0.82 RG 0.6 w ${MARGIN} ${(y - 4).toFixed(1)} m ${PAGE_W - MARGIN} ${(y - 4).toFixed(1)} l S`);
      for (const cells of block.rows) row(cells, cells[0].startsWith("Total") || cells[0].includes("Total"));
      y -= 10;
      continue;
    }
    const style = styles[block.kind], lead = style.size * 1.38, indent = block.kind === "bullet" ? 12 : 0;
    const lines = wrap(block.text, style.size, style.bold, PAGE_W - 2 * MARGIN - indent);
    y -= style.before; ensure(lead * Math.min(lines.length, 3));
    lines.forEach((line, i) => {
      ensure(lead); y -= lead;
      if (block.kind === "bullet" && i === 0) text(MARGIN, style.size, true, GREEN, "•");
      text(MARGIN + indent, style.size, style.bold, style.color, line);
    });
    y -= style.after;
  }

  const total = pages.length;
  pages.forEach((page, i) => {
    page.push(`0.8 0.84 0.82 RG 0.6 w ${MARGIN} 52 m ${PAGE_W - MARGIN} 52 l S`);
    page.push(`BT ${MUTED} /F1 7.5 Tf ${MARGIN} 40 Td ${pdfString(`${footer} \tPage ${i + 1} of ${total}`)} Tj ET`);
  });

  // Objects: 1 catalog, 2 page tree, 3-4 fonts, then a page + content stream pair per page.
  const objects: string[] = [];
  const kids = pages.map((_, i) => `${5 + i * 2} 0 R`).join(" ");
  objects.push("<< /Type /Catalog /Pages 2 0 R >>");
  objects.push(`<< /Type /Pages /Kids [${kids}] /Count ${total} >>`);
  objects.push("<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>");
  objects.push("<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold /Encoding /WinAnsiEncoding >>");
  pages.forEach((page, i) => {
    const content = page.join("\n");
    objects.push(`<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${PAGE_W} ${PAGE_H}] /Resources << /Font << /F1 3 0 R /F2 4 0 R >> >> /Contents ${6 + i * 2} 0 R >>`);
    objects.push(`<< /Length ${Buffer.byteLength(content, "latin1")} >>\nstream\n${content}\nendstream`);
  });

  let pdf = "%PDF-1.4\n%\xE2\xE3\xCF\xD3\n";
  const offsets = objects.map((body, i) => { const offset = Buffer.byteLength(pdf, "latin1"); pdf += `${i + 1} 0 obj\n${body}\nendobj\n`; return offset; });
  const xref = Buffer.byteLength(pdf, "latin1");
  pdf += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n${offsets.map(o => `${String(o).padStart(10, "0")} 00000 n \n`).join("")}`;
  pdf += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
  return Buffer.from(pdf, "latin1");
}
