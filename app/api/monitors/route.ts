import { NextResponse } from "next/server";
import { z } from "zod";
import { createMonitor, enqueue } from "@/lib/research";
import { queryAll } from "@/lib/db";
export async function GET(request:Request){const id=new URL(request.url).searchParams.get("project");return NextResponse.json({monitors:id?queryAll(`SELECT m.*,s.title,s.uri FROM monitors m JOIN sources s ON s.id=m.source_id WHERE m.project_id=? ORDER BY m.created_at DESC`,id):[]});}
export async function POST(request:Request){const p=z.object({projectId:z.string().uuid(),sourceId:z.string().uuid(),cadenceMinutes:z.number().int().min(5).max(525600)}).safeParse(await request.json());if(!p.success)return NextResponse.json({error:p.error.issues[0]?.message},{status:400});return NextResponse.json({id:createMonitor(p.data.projectId,p.data.sourceId,p.data.cadenceMinutes)},{status:201});}
export async function PATCH(request:Request){const p=z.object({projectId:z.string().uuid(),sourceId:z.string().uuid()}).safeParse(await request.json());if(!p.success)return NextResponse.json({error:"Invalid refresh request"},{status:400});return NextResponse.json({jobId:enqueue("source_refresh",p.data.projectId,{sourceId:p.data.sourceId})});}
