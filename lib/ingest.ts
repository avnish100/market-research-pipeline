import fs from "node:fs/promises";
import path from "node:path";
import { PDFParse } from "pdf-parse";
import { addDocument, dataRoot, queryAll } from "./db";
import { detectReportYear } from "./text";
import type { Document } from "./types";

/** An upload problem the user can fix; `status` is the HTTP status the API should return. */
export class IngestError extends Error {
  constructor(message: string, readonly status = 422) { super(message); }
}

export async function extractPdfText(buffer: Buffer): Promise<{ text: string; pages: number }> {
  const parser = new PDFParse({ data: buffer });
  try { const extracted = await parser.getText(); return { text: extracted.text, pages: extracted.total }; }
  finally { await parser.destroy(); }
}

/** Reuses the spelling of a company already in the project ("mercedes-benz" → "Mercedes-Benz"), so years line up per company. */
export function canonicalCompany(projectId: string, company: string): string {
  const name = company.trim().replace(/\s+/g, " ");
  const existing = queryAll<{ company: string }>("SELECT DISTINCT company FROM documents WHERE project_id=?", projectId);
  return existing.find(row => row.company.toLowerCase() === name.toLowerCase())?.company || name;
}

/**
 * Parses, validates and stores one annual-report PDF. The reporting year is read from the document itself:
 * a blank year is filled in from it, and a year that contradicts the document's cover is rejected.
 */
export async function ingestPdf(input: { projectId: string; buffer: Buffer; filename: string; company: string; year?: number }): Promise<Document> {
  let extracted: { text: string; pages: number };
  try { extracted = await extractPdfText(input.buffer); }
  catch (error) { console.error(error); throw new IngestError("The PDF could not be parsed."); }
  if (extracted.text.trim().length < 200) throw new IngestError("This PDF has no extractable text. OCR it before uploading.");

  const detected = detectReportYear(extracted.text, input.filename);
  if (input.year && detected?.source === "text" && detected.year !== input.year)
    throw new IngestError(`This report is for FY${detected.year}, but ${input.year} was entered. Correct the reporting year and upload again.`);
  const year = input.year || detected?.year;
  if (!year) throw new IngestError("The reporting year could not be read from this PDF. Enter it manually.", 400);

  const stored = `${crypto.randomUUID()}-${input.filename.replace(/[^a-zA-Z0-9._-]/g, "_")}`;
  const destination = path.join(dataRoot(), "uploads", stored);
  await fs.writeFile(destination, input.buffer);
  return addDocument({ projectId: input.projectId, company: canonicalCompany(input.projectId, input.company), year, filename: input.filename, path: destination, pages: extracted.pages, text: extracted.text });
}
