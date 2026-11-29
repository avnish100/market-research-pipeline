import { NextResponse } from "next/server";
import { getProject } from "@/lib/db";
import { withStaleNotice } from "@/lib/review-text";

export const runtime = "nodejs";

export async function GET(request: Request, context: { params: Promise<{ id: string }> }) {
  const { id } = await context.params;
  const project = getProject(id);
  if (!project?.report) return NextResponse.json({ error: "Report is not ready" }, { status: 404 });
  const download = new URL(request.url).searchParams.get("download") === "1";
  return new NextResponse(withStaleNotice(project.report.content, project.stale), {
    headers: {
      "content-type": "text/markdown; charset=utf-8",
      ...(download ? { "content-disposition": `attachment; filename="${project.name.toLowerCase().replace(/[^a-z0-9]+/g, "-")}.md"` } : {}),
    },
  });
}
