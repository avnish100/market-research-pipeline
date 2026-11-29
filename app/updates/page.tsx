import WorkspaceFrame,{activeProject,ResearchHeader} from "@/app/components/workspace-frame";
import { UpdatesWorkspace } from "@/app/components/module-clients";
import { ensureDocumentSources,listSources } from "@/lib/research";
import { queryAll } from "@/lib/db";
export const dynamic="force-dynamic";
export default async function Page({searchParams}:{searchParams:Promise<{project?:string}>}){const{project}=await searchParams;const p=activeProject(project);if(p)ensureDocumentSources(p.id);const monitors=p?queryAll<any>(`SELECT m.*,s.title,s.uri FROM monitors m JOIN sources s ON s.id=m.source_id WHERE m.project_id=? ORDER BY m.created_at DESC`,p.id).map(row=>({...row})):[];return <WorkspaceFrame active="/updates" projectId={p?.id}><div className="research-content"><ResearchHeader section="08 · MONITOR WHAT MATTERS" title="Living updates" subtitle="Detect source changes, create review work and refresh only the affected research."/>{p?<UpdatesWorkspace projectId={p.id} sources={listSources(p.id)} initial={monitors}/>:<div className="empty-research">Create a project first.</div>}</div></WorkspaceFrame>}
