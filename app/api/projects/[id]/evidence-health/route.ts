import { NextResponse } from "next/server";
import { getEvidenceHealth, runEvidenceHealth } from "@/lib/evidence-health";
import { projectExists } from "@/lib/db";

export const runtime = "nodejs";
export const maxDuration = 120;

export async function GET(_request: Request, context: { params: Promise<{ id: string }> }) {
  const { id } = await context.params;
  if (!projectExists(id)) return NextResponse.json({ error: "Project not found" }, { status: 404 });
  return NextResponse.json(getEvidenceHealth(id));
}

export async function POST(_request: Request, context: { params: Promise<{ id: string }> }) {
  const { id } = await context.params;
  if (!projectExists(id)) return NextResponse.json({ error: "Project not found" }, { status: 404 });
  try {
    return NextResponse.json(await runEvidenceHealth(id, "Manual evidence health assessment"));
  } catch (error) {
    console.error(error);
    return NextResponse.json({ error: error instanceof Error ? error.message : "Evidence health scoring failed" }, { status: 500 });
  }
}
