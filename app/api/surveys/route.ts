import { NextResponse } from "next/server";
import { z } from "zod";
import { createSurvey, listSurveys } from "@/lib/research";

const schema = z.object({ projectId: z.string().uuid(), title: z.string().min(3).max(150), description: z.string().max(1000).optional(), questions: z.array(z.object({ type: z.enum(["single","multiple","scale","numeric","text"]), label: z.string().min(2).max(300), required: z.boolean().optional(), options: z.array(z.string().min(1).max(100)).max(20).optional() })).min(1).max(50) });
export async function GET(request: Request) { const projectId = new URL(request.url).searchParams.get("project"); return NextResponse.json({ surveys: projectId ? listSurveys(projectId) : [] }); }
export async function POST(request: Request) { const parsed=schema.safeParse(await request.json()); if(!parsed.success) return NextResponse.json({error:parsed.error.issues[0]?.message},{status:400}); return NextResponse.json({survey:createSurvey(parsed.data.projectId,parsed.data)},{status:201}); }
