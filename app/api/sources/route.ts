import { NextResponse } from "next/server";
import { z } from "zod";
import { readSheet } from "read-excel-file/node";
import { approveSource, ensureDocumentSources, ingestFileSource, ingestUrl, listSources } from "@/lib/research";
const schema=z.object({projectId:z.string().uuid(),url:z.string().url(),classification:z.enum(["public","internal","confidential"]).optional()});
export async function GET(request:Request){const projectId=new URL(request.url).searchParams.get("project");if(!projectId)return NextResponse.json({sources:[]});ensureDocumentSources(projectId);return NextResponse.json({sources:listSources(projectId)});}
export async function POST(request:Request){
  try {
    if ((request.headers.get("content-type")||"").includes("multipart/form-data")) {
      const form=await request.formData(), projectId=String(form.get("projectId")||""), classification=String(form.get("classification")||"internal"), file=form.get("file");
      if(!z.string().uuid().safeParse(projectId).success||!(file instanceof File)) return NextResponse.json({error:"A project and file are required."},{status:400});
      if(file.size>5_000_000) return NextResponse.json({error:"Files are limited to 5 MB."},{status:413});
      const extension=file.name.split(".").pop()?.toLowerCase();
      if(!["csv","xlsx","txt"].includes(extension||"")) return NextResponse.json({error:"Upload a CSV, XLSX or TXT file."},{status:415});
      let content:string, metadata:Record<string,unknown>={size:file.size};
      if(extension==="xlsx") { const rows=await readSheet(Buffer.from(await file.arrayBuffer())); content=rows.map(row=>row.map(value=>String(value??"").replaceAll("\t"," ")).join("\t")).join("\n"); metadata={...metadata,rows:rows.length,columns:Math.max(0,...rows.map(row=>row.length))}; }
      else content=await file.text();
      return NextResponse.json({source:ingestFileSource(projectId,{title:file.name,kind:extension==="txt"?"text":extension as "csv"|"xlsx",content,classification,metadata})},{status:201});
    }
    const parsed=schema.safeParse(await request.json());if(!parsed.success)return NextResponse.json({error:parsed.error.issues[0]?.message},{status:400});
    return NextResponse.json({source:await ingestUrl(parsed.data.projectId,parsed.data.url,parsed.data.classification)},{status:201});
  } catch(error){return NextResponse.json({error:error instanceof Error?error.message:"Source ingestion failed"},{status:422});}
}
export async function PATCH(request:Request){const parsed=z.object({projectId:z.string().uuid(),sourceId:z.string().uuid(),status:z.literal("approved")}).safeParse(await request.json());if(!parsed.success)return NextResponse.json({error:"Invalid approval"},{status:400});approveSource(parsed.data.projectId,parsed.data.sourceId);return NextResponse.json({ok:true});}
