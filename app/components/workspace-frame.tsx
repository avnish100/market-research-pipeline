import Link from "next/link";
import { BarChart3, BookOpen, ClipboardList, Database, FileSearch, LayoutDashboard, Network, RefreshCw, ShieldCheck } from "lucide-react";
import { getProject, listProjects } from "@/lib/db";
import WorkflowRail,{StepGuide,WorkflowFooter,type WorkflowCounts} from "./workflow-rail";

const nav = [
  ["/", "Overview", LayoutDashboard], ["/planner", "Research plan", Network], ["/evidence", "Evidence collection", Database],
  ["/survey", "Surveys · optional", ClipboardList], ["/insights", "Analysis", BarChart3], ["/governance", "Human review", ShieldCheck],
  ["/studio", "Report delivery", BookOpen], ["/updates", "Monitoring", RefreshCw],
] as const;

export function activeProject(projectId?: string) {
  const projects = listProjects(); const id = projectId || projects[0]?.id; return id ? getProject(id) : null;
}

export default function WorkspaceFrame({ active, projectId, children }: { active: string; projectId?: string; children: React.ReactNode }) {
  const project = activeProject(projectId); const query = project ? `?project=${project.id}` : "";
  const counts:WorkflowCounts={surveys:project?.stats.surveys||0,topics:project?.stats.topics||0,sources:project?.stats.sources||0,claims:project?.stats.numericClaims||0,insights:project?.insights.length||0,openReviews:project?.stats.openReviews||0,published:project?.stats.publications||0,monitors:project?.stats.monitors||0};
  return <div className="research-shell"><aside className="research-sidebar"><div className="research-brand"><div className="research-brand-mark">AXON</div><h2>Living Market<br/>Intelligence</h2><small>RESEARCH. CONNECTED. CONTINUOUS.</small></div><div className="research-nav-label">Research workflow</div><nav className="research-nav">{nav.map(([href,label,Icon]) => <Link className={active===href?"active":""} href={`${href}${query}`} key={href}><Icon/><span>{label}</span>{href==="/governance" && project?.stats.openReviews ? <b>{project.stats.openReviews}</b>:null}</Link>)}</nav><div className="research-sidebar-foot"><FileSearch/><strong>Axon Research OS</strong><small>Single private workspace</small></div></aside><main className="research-main"><header className="research-topbar"><div className="project-chip"><i><FileSearch size={16}/></i><div><small>ACTIVE RESEARCH PROJECT</small><strong>{project?.name || "Create your first project"}</strong></div></div><div className="topbar-actions"><div className="topbar-search">⌕ &nbsp; Search workspace…</div>{counts.openReviews?<Link className="pending-chip" href={`/governance${query}`}>{counts.openReviews} pending</Link>:null}<span className="analyst-avatar">RA</span></div></header>{project?<WorkflowRail active={active} projectId={project.id} counts={counts}/>:null}<StepGuide active={active}/>{children}<WorkflowFooter active={active} projectId={project?.id}/></main></div>;
}

export function ResearchHeader({ section, title, subtitle, action }: { section: string; title: string; subtitle: string; action?: React.ReactNode }) {
  return <><div className="research-breadcrumb">Research workspace &nbsp;›&nbsp; {title}</div><div className="research-title-row"><div><div className="research-kicker">{section}</div><h1>{title}</h1><p>{subtitle}</p></div>{action}</div></>;
}
