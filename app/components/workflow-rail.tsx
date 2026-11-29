import Link from "next/link";

export type WorkflowCounts = {
  surveys: number;
  topics: number;
  sources: number;
  claims: number;
  insights: number;
  openReviews: number;
  published: number;
  monitors: number;
};

const phases = [
  { key: "scope", label: "Scope", detail: "Set the brief", href: "/" },
  { key: "plan", label: "Plan", detail: "Define questions", href: "/planner" },
  { key: "collect", label: "Collect", detail: "Add evidence", href: "/evidence" },
  { key: "process", label: "Process", detail: "Clean & validate", href: "/#pipeline" },
  { key: "analyse", label: "Analyse", detail: "Find signals", href: "/insights" },
  { key: "review", label: "Review", detail: "Human decision", href: "/governance" },
  { key: "publish", label: "Deliver", detail: "Shape report", href: "/studio" },
  { key: "monitor", label: "Monitor", detail: "Stay current", href: "/updates" },
] as const;

function phaseState(key: string, counts: WorkflowCounts) {
  if (key === "scope") return "complete";
  if (key === "plan") return counts.topics ? "complete" : "ready";
  if (key === "collect") return counts.sources ? "complete" : counts.topics ? "ready" : "locked";
  if (key === "process") return counts.claims ? "complete" : counts.sources ? "ready" : "locked";
  if (key === "analyse") return counts.insights ? "complete" : counts.claims ? "ready" : "locked";
  if (key === "review") return counts.openReviews ? "attention" : counts.insights ? "complete" : "locked";
  if (key === "publish") return counts.published ? "complete" : counts.insights && !counts.openReviews ? "ready" : "locked";
  return counts.monitors ? "complete" : counts.published ? "ready" : "locked";
}

export default function WorkflowRail({ active, projectId, counts }: { active: string; projectId?: string; counts: WorkflowCounts }) {
  const query = projectId ? `?project=${projectId}` : "";
  const target=(href:string)=>href==="/#pipeline"?`/${query}#pipeline`:`${href}${query}`;
  const complete = phases.filter(phase => phaseState(phase.key, counts) === "complete").length;
  return <section className="workflow-wrap" aria-label="Research lifecycle">
    <div className="workflow-heading"><div><strong>Connected research lifecycle</strong><span>Move from demand to a living publication</span></div><b>{complete}/{phases.length} complete</b></div>
    <div className="workflow-rail">{phases.map((phase, index) => {
      const state = phaseState(phase.key, counts), current = active === phase.href || (active === "/" && phase.key === "scope");
      return <Link href={target(phase.href)} className={`${state} ${current ? "current" : ""}`} key={phase.key}>
        <i>{state === "complete" ? "✓" : String(index + 1).padStart(2, "0")}</i><span><strong>{phase.label}</strong><small>{state === "attention" ? `${counts.openReviews} decisions` : phase.detail}</small></span>
      </Link>;
    })}</div>
  </section>;
}

export function WorkflowFooter({ active, projectId }: { active: string; projectId?: string }) {
  const query = projectId ? `?project=${projectId}` : "";
  const target=(href:string)=>href==="/#pipeline"?`/${query}#pipeline`:`${href}${query}`;
  const index = phases.findIndex(phase => phase.href === active);
  if (index < 0) return null;
  const previous = phases[index - 1], next = phases[index + 1];
  return <nav className="workflow-footer" aria-label="Workflow navigation">
    <div>{previous ? <Link href={target(previous.href)}>← {previous.label}</Link> : <span/>}<small>Research workflow</small>{next ? <Link className="next" href={target(next.href)}>{next.label} →</Link> : <Link className="next" href={`/${query}`}>Overview →</Link>}</div>
  </nav>;
}

const guides:Record<string,{step:string;purpose:string;input:string;done:string;next:string}>={
  "/planner":{step:"02 · Plan",purpose:"Turn the research brief into answerable questions and evidence requirements.",input:"Project objective and optional survey demand",done:"Priority topics and collection tasks are clear",next:"Collect the required evidence"},
  "/evidence":{step:"03 · Collect",purpose:"Build one approved, versioned evidence base from reports, files and public URLs.",input:"Research plan and source material",done:"Required sources are present and approved",next:"Run cleaning and validation"},
  "/survey":{step:"Optional · Survey",purpose:"Collect primary demand or stakeholder input when desk research cannot answer the question.",input:"A defined audience and decision question",done:"Responses are sufficient for the intended directional use",next:"Return to planning or evidence collection"},
  "/insights":{step:"05 · Analyse",purpose:"Synthesize validated evidence into traceable findings, comparisons and implications.",input:"Clean evidence and structured claims",done:"Every material insight cites valid evidence",next:"Review exceptions and findings"},
  "/governance":{step:"06 · Review",purpose:"Keep judgement with people where evidence conflicts, confidence is low or publication is material.",input:"Agent recommendations and flagged work items",done:"Material decisions have an owner and rationale",next:"Shape the deliverable"},
  "/studio":{step:"07 · Deliver",purpose:"Turn approved findings into a coherent, audience-ready research report.",input:"Reviewed insights, figures and caveats",done:"A publication snapshot is approved",next:"Monitor important sources"},
  "/updates":{step:"08 · Monitor",purpose:"Detect source changes and refresh only the affected research.",input:"Published report and monitorable URLs",done:"Critical sources have an owner and cadence",next:"Review changes as new work items"},
};

export function StepGuide({active}:{active:string}){const guide=guides[active];if(!guide)return null;return <div className="step-guide"><div><small>{guide.step}</small><strong>{guide.purpose}</strong></div><dl><div><dt>Starts with</dt><dd>{guide.input}</dd></div><div><dt>Done when</dt><dd>{guide.done}</dd></div><div><dt>Then</dt><dd>{guide.next}</dd></div></dl></div>}
