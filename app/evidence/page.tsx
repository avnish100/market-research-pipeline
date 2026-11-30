import WorkspaceFrame,{activeProject,ResearchHeader} from "@/app/components/workspace-frame";
import { EvidenceWorkspace } from "@/app/components/module-clients";
import EvidenceHealthPanel from "@/app/components/evidence-health-panel";
import { ensureDocumentSources,listSources } from "@/lib/research";
import { getEvidenceHealth } from "@/lib/evidence-health";
export const dynamic="force-dynamic";
export default async function Page({searchParams}:{searchParams:Promise<{project?:string}>}){const{project}=await searchParams;const p=activeProject(project);if(p)ensureDocumentSources(p.id);return <WorkspaceFrame active="/evidence" projectId={p?.id}><div className="research-content"><ResearchHeader section="03 · COLLECT THE EVIDENCE" title="Evidence collection" subtitle="Bring reports, files, webpages and optional survey evidence into one versioned source library." action={<a className="research-button secondary" href={`/?project=${p?.id||""}#upload`}>Upload PDF</a>}/>{p?<><EvidenceHealthPanel projectId={p.id} initial={getEvidenceHealth(p.id)}/><EvidenceWorkspace projectId={p.id} initial={listSources(p.id)}/></>:<div className="empty-research">Create a project first.</div>}</div></WorkspaceFrame>}
