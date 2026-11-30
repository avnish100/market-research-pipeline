import { NextResponse } from "next/server";
import { z } from "zod";
import { projectExists } from "@/lib/db";
import { IngestError, ingestPdf } from "@/lib/ingest";
import { enqueueEvidenceHealth } from "@/lib/research";

export const runtime = "nodejs";

// Year is optional: when blank it is read from the report itself (see ingestPdf).
const metadata = z.object({
  company: z.string().trim().min(2).max(100),
  year: z.preprocess(v => (v === "" || v === null ? undefined : v), z.coerce.number().int().min(1990).max(new Date().getFullYear() + 1).optional()),
});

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
    const document = await ingestPdf({ projectId: id, buffer: Buffer.from(await file.arrayBuffer()), filename: file.name, company: parsed.data.company, year: parsed.data.year });
    enqueueEvidenceHealth(id, "Annual report uploaded");
    return NextResponse.json({ document }, { status: 201 });
  } catch (error) {
    if (error instanceof IngestError) return NextResponse.json({ error: error.message }, { status: error.status });
    console.error(error);
    return NextResponse.json({ error: "The PDF could not be stored." }, { status: 500 });
  }
}
