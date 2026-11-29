import { NextResponse } from "next/server";
import { queryAll } from "@/lib/db";
export async function GET(request:Request){const id=new URL(request.url).searchParams.get("project");if(!id)return NextResponse.json({reviews:[],events:[]});return NextResponse.json({reviews:queryAll("SELECT * FROM work_items WHERE project_id=? ORDER BY status='open' DESC,created_at DESC",id),events:queryAll("SELECT * FROM audit_events WHERE project_id=? ORDER BY created_at DESC LIMIT 200",id)});}
