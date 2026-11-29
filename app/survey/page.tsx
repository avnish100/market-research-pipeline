import WorkspaceFrame,{activeProject,ResearchHeader} from "@/app/components/workspace-frame";
import { SurveyWorkspace } from "@/app/components/module-clients";
import { listSurveys } from "@/lib/research";
export const dynamic="force-dynamic";
export default async function Page({searchParams}:{searchParams:Promise<{project?:string}>}){const{project}=await searchParams;const p=activeProject(project);return <WorkspaceFrame active="/survey" projectId={p?.id}><div className="research-content"><ResearchHeader section="OPTIONAL COLLECTION METHOD" title="Survey intelligence" subtitle="Use primary research when existing evidence cannot answer the decision question."/>{p?<SurveyWorkspace projectId={p.id} initial={listSurveys(p.id)}/>:<div className="empty-research">Create a project first.</div>}</div></WorkspaceFrame>}
