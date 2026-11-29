import { NextResponse } from "next/server";
import { z } from "zod";
import { getProject } from "@/lib/db";
import { resolveWorkItem } from "@/lib/pipeline";
import { audit } from "@/lib/research";

export const runtime = "nodejs";

const schema = z.object({ action: z.enum(["approve", "reject"]), selectedClaimId: z.string().optional(), note: z.string().max(1000).optional(), durationSeconds: z.number().min(0).max(86400).optional() });

export async function POST(request: Request, context: { params: Promise<{ id: string; itemId: string }> }) {
  const { id, itemId } = await context.params;
  const parsed = schema.safeParse(await request.json());
  if (!parsed.success) return NextResponse.json({ error: parsed.error.issues[0]?.message }, { status: 400 });
  try {
    await resolveWorkItem(id, itemId, parsed.data);
    audit(id,`review.${parsed.data.action}`,"work_item",itemId,parsed.data.note||null,{selectedClaimId:parsed.data.selectedClaimId});
    return NextResponse.json({ project: getProject(id) });
  } catch (error) {
    return NextResponse.json({ error: error instanceof Error ? error.message : "Review failed" }, { status: 400 });
  }
}
