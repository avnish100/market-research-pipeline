import { NextResponse } from "next/server";
import { z } from "zod";
import { publishSurvey } from "@/lib/research";
export async function POST(request:Request,context:{params:Promise<{id:string}>}){const{id}=await context.params;const parsed=z.object({projectId:z.string().uuid()}).safeParse(await request.json());if(!parsed.success)return NextResponse.json({error:"Project is required"},{status:400});return NextResponse.json({token:publishSurvey(parsed.data.projectId,id)});}
