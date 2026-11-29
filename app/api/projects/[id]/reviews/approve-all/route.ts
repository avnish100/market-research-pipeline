import { NextResponse } from "next/server";
import { z } from "zod";
import { getProject } from "@/lib/db";
import { approveAllWorkItems } from "@/lib/pipeline";
import { audit } from "@/lib/research";

export const runtime = "nodejs";

const schema = z.object({ note: z.string().trim().max(1000).optional() });

export async function POST(request: Request, context: { params: Promise<{ id: string }> }) {
  const { id } = await context.params;
  const parsed = schema.safeParse(await request.json().catch(() => ({})));
  if (!parsed.success) return NextResponse.json({ error: parsed.error.issues[0]?.message }, { status: 400 });
  try {
    const { approved, remaining } = await approveAllWorkItems(id, parsed.data.note || undefined);
    audit(id,"review.approve_all","work_item",null,parsed.data.note||"Batch approval",{approved,remaining});
    return NextResponse.json({ approved, remaining, project: getProject(id) });
  } catch (error) {
    return NextResponse.json({ error: error instanceof Error ? error.message : "Batch approval failed" }, { status: 400 });
  }
}
