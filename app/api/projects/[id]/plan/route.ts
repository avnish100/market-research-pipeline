import { NextResponse } from "next/server";
import { generatePlan } from "@/lib/research";
import { queryAll } from "@/lib/db";
export async function POST(_:Request,context:{params:Promise<{id:string}>}){const{id}=await context.params;generatePlan(id);return NextResponse.json(plan(id));}
export async function GET(_:Request,context:{params:Promise<{id:string}>}){const{id}=await context.params;return NextResponse.json(plan(id));}
function plan(id:string){return{topics:queryAll("SELECT * FROM research_topics WHERE project_id=? ORDER BY demand DESC",id),requirements:queryAll("SELECT r.* FROM research_requirements r JOIN research_topics t ON t.id=r.topic_id WHERE t.project_id=? ORDER BY r.code",id),tasks:queryAll("SELECT * FROM collection_tasks WHERE project_id=?",id)};}
