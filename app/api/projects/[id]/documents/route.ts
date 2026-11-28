import { NextResponse } from "next/server";
import fs from "node:fs/promises";
import path from "node:path";
import { PDFParse } from "pdf-parse";
import { z } from "zod";
import { addDocument, dataRoot, projectExists } from "@/lib/db";

export const runtime = "nodejs";

const metadata = z.object({ company: z.string().trim().min(2).max(100), year: z.coerce.number().int().min(1990).max(new Date().getFullYear() + 1) });

export async function POST(request: Request, context: { params: Promise<{ id: string }> }) {
  const { id } = await context.params;
  if (!projectExists(id)) return NextResponse.json({ error: "Project not found" }, { status: 404 });
  const form = await request.formData();
  const parsed = metadata.safeParse({ company: form.get("company"), year: form.get("year") });
  const file = form.get("file");
  if (!parsed.success) return NextResponse.json({ error: parsed.error.issues[0]?.message }, { status: 400 });
  if (!(file instanceof File) || file.type !== "application/pdf") return NextResponse.json({ error: "Choose a PDF annual report." }, { status: 400 });
  if (file.size > 40 * 1024 * 1024) return NextResponse.json({ error: "PDF must be smaller than 40 MB." }, { status: 413 });

  try {
    const buffer = Buffer.from(await file.arrayBuffer());
    const parser = new PDFParse({ data: buffer });
    const extracted = await parser.getText();
    await parser.destroy();
    if (extracted.text.trim().length < 200) return NextResponse.json({ error: "This PDF has no extractable text. OCR it before uploading." }, { status: 422 });
    const safeName = file.name.replace(/[^a-zA-Z0-9._-]/g, "_");
    const stored = `${crypto.randomUUID()}-${safeName}`;
    const destination = path.join(dataRoot(), "uploads", stored);
    await fs.writeFile(destination, buffer);
    const document = addDocument({ projectId: id, company: parsed.data.company, year: parsed.data.year, filename: file.name, path: destination, pages: extracted.total, text: extracted.text });
    return NextResponse.json({ document }, { status: 201 });
  } catch (error) {
    console.error(error);
    return NextResponse.json({ error: "The PDF could not be parsed." }, { status: 422 });
  }
}
