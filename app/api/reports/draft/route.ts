import { NextResponse } from "next/server";
import { z } from "zod";
import { getProject, projectExists } from "@/lib/db";
import { withStaleNotice } from "@/lib/review-text";
import { currentDraft, publishSnapshot, PublicationBlockedError, saveDraft } from "@/lib/research";

const schema = z.object({ projectId: z.string().uuid(), content: z.string().min(20).max(500000), publish: z.boolean().optional() });

export async function GET(request: Request) {
  const projectId = new URL(request.url).searchParams.get("project");
  if (!z.string().uuid().safeParse(projectId).success) return NextResponse.json({ error: "Project is required." }, { status: 400 });
  const draft = currentDraft(projectId!);
  if (!draft) return NextResponse.json({ error: "No report draft exists yet." }, { status: 404 });
  return new Response(withStaleNotice(draft.content, getProject(projectId!)?.stale ?? false), { headers: { "content-type": "text/markdown; charset=utf-8", "content-disposition": `attachment; filename="research-report-${projectId!.slice(0, 8)}.md"` } });
}

export async function POST(request: Request) {
  const parsed = schema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: parsed.error.issues[0]?.message ?? "Invalid draft." }, { status: 400 });
  if (!projectExists(parsed.data.projectId)) return NextResponse.json({ error: "Project not found" }, { status: 404 });
  saveDraft(parsed.data.projectId, parsed.data.content);
  if (!parsed.data.publish) return NextResponse.json({ ok: true });
  try {
    return NextResponse.json({ ok: true, version: publishSnapshot(parsed.data.projectId, parsed.data.content) });
  } catch (error) {
    if (error instanceof PublicationBlockedError) return NextResponse.json({ error: error.message }, { status: 409 });
    throw error;
  }
}
