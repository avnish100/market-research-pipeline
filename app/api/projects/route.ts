import { NextResponse } from "next/server";
import { z } from "zod";
import { createProject, listProjects } from "@/lib/db";
import { audit } from "@/lib/research";

export const runtime = "nodejs";

const schema = z.object({
  name: z.string().trim().min(3).max(120),
  objective: z.string().trim().min(10).max(1000),
  geography: z.string().trim().min(2).max(80),
});

export async function GET() {
  return NextResponse.json({ projects: listProjects() });
}

export async function POST(request: Request) {
  const parsed = schema.safeParse(await request.json());
  if (!parsed.success) return NextResponse.json({ error: parsed.error.issues[0]?.message }, { status: 400 });
  const project=createProject(parsed.data); audit(project.id,"project.created","project",project.id); return NextResponse.json({ project }, { status: 201 });
}
