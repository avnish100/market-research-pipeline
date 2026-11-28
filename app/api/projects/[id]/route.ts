import { NextResponse } from "next/server";
import { z } from "zod";
import { getProject, projectExists } from "@/lib/db";
import { setBaseline } from "@/lib/pipeline";

export const runtime = "nodejs";

const patch = z.object({ baselineMinutes: z.number().positive().max(100000).nullable() });

export async function PATCH(request: Request, context: { params: Promise<{ id: string }> }) {
  const { id } = await context.params;
  if (!projectExists(id)) return NextResponse.json({ error: "Project not found" }, { status: 404 });
  const parsed = patch.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: "Enter the baseline as a positive number of minutes." }, { status: 400 });
  await setBaseline(id, parsed.data.baselineMinutes);
  return NextResponse.json({ project: getProject(id) });
}

export async function GET(_request: Request, context: { params: Promise<{ id: string }> }) {
  const { id } = await context.params;
  const project = getProject(id);
  if (!project) return NextResponse.json({ error: "Project not found" }, { status: 404 });
  return NextResponse.json({ project });
}
