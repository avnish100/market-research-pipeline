import { NextResponse } from "next/server";
import { getProject, projectExists, touchProject } from "@/lib/db";
import { runPipeline } from "@/lib/pipeline";

export const runtime = "nodejs";
export const maxDuration = 300;

export async function POST(_request: Request, context: { params: Promise<{ id: string }> }) {
  const { id } = await context.params;
  if (!projectExists(id)) return NextResponse.json({ error: "Project not found" }, { status: 404 });
  try {
    await runPipeline(id);
    return NextResponse.json({ project: getProject(id) });
  } catch (error) {
    console.error(error);
    touchProject(id, { status: "failed" });
    return NextResponse.json({ error: error instanceof Error ? error.message : "Pipeline failed" }, { status: 500 });
  }
}
