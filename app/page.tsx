"use client";

import { FormEvent, useCallback, useEffect, useState } from "react";
import type { Project, ProjectDetail, WorkItem } from "@/lib/types";
import { resolutionText, STALE_NOTICE } from "@/lib/review-text";
import RunMetricsCard from "./run-metrics";
import WorkflowRail from "./components/workflow-rail";

const stages = [
  ["collect", "Collect", "PDF extraction"], ["clean", "Clean", "Noise & duplicates"],
  ["validate", "Validate", "Claims & figures"], ["analyze", "Analyse", "Themes & deltas"],
  ["structure", "Review", "Human checkpoint"], ["deliver", "Deliver", "Report & record"],
] as const;

const workers = [
  { name: "Ingestion worker", kind: "Deterministic", description: "Extracts text and page boundaries from every uploaded PDF, then creates source-linked evidence chunks.", output: "Evidence passages" },
  { name: "Evidence cleaner", kind: "Deterministic", description: "Normalizes broken PDF text and removes boilerplate, duplicates and low-signal passages.", output: "Clean evidence set" },
  { name: "Claims validator", kind: "Deterministic", description: "Finds financial and operating KPIs, standardizes units and creates review items when values conflict.", output: "Claims + exceptions" },
  { name: "Market analyst", kind: "LLM / fallback", description: "Synthesizes financials, electrification, segments, demand, risks and opportunities using only valid evidence IDs.", output: "Cited insights" },
  { name: "Review coordinator", kind: "Human checkpoint", description: "Pauses material exceptions for approval, rejection or value selection and records the rationale.", output: "Audit decisions" },
  { name: "Report composer", kind: "Deterministic", description: "Builds the visual and Markdown deliverables from validated figures, insights, caveats and review history.", output: "Final report" },
] as const;

async function request<T>(url: string, init?: RequestInit): Promise<T> {
  const response = await fetch(url, init); const data = await response.json();
  if (!response.ok) throw new Error(data.error || "Request failed");
  return data;
}

export default function Home() {
  const [projects, setProjects] = useState<Project[]>([]);
  const [project, setProject] = useState<ProjectDetail | null>(null);
  const [busy, setBusy] = useState(""); const [error, setError] = useState("");
  const [showNew, setShowNew] = useState(false); const [showUpload, setShowUpload] = useState(false);
  const [review, setReview] = useState<WorkItem | null>(null);

  const loadProject = useCallback(async (id: string) => {
    const data = await request<{ project: ProjectDetail }>(`/api/projects/${id}`); setProject(data.project);
    // Keep the selection in the URL so other workspaces' links and a reload come back to this project.
    window.history.replaceState(null, "", `/?project=${id}${window.location.hash}`);
  }, []);
  const load = useCallback(async () => {
    const data = await request<{ projects: Project[] }>("/api/projects"); setProjects(data.projects);
    const requested = new URLSearchParams(window.location.search).get("project");
    const selected = data.projects.find(p => p.id === requested) ?? data.projects[0];
    if (selected) await loadProject(selected.id); else setShowNew(true);
  }, [loadProject]);
  useEffect(() => {
    load().then(() => { if (window.location.hash === "#upload") setShowUpload(true); }).catch(e => setError(e.message));
  }, [load]);

  async function createProject(event: FormEvent<HTMLFormElement>) {
    event.preventDefault(); setBusy("Creating project"); setError(""); const form = new FormData(event.currentTarget);
    try {
      const data = await request<{ project: Project }>("/api/projects", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(Object.fromEntries(form)) });
      setShowNew(false); await load(); await loadProject(data.project.id);
    } catch (e) { setError((e as Error).message); } finally { setBusy(""); }
  }

  async function upload(event: FormEvent<HTMLFormElement>) {
    event.preventDefault(); if (!project) return; setBusy("Extracting PDF"); setError("");
    try { await request(`/api/projects/${project.id}/documents`, { method: "POST", body: new FormData(event.currentTarget) }); setShowUpload(false); await loadProject(project.id); }
    catch (e) { setError((e as Error).message); } finally { setBusy(""); }
  }

  async function run() {
    if (!project) return;
    if (project.status !== "draft" && !window.confirm("Rerun the pipeline? Evidence, insights and the report will be rebuilt. Your decisions on unchanged conflicts are kept.")) return;
    setBusy("Running research pipeline"); setError("");
    let poll: number | undefined;
    try {
      const running = request<{ project: ProjectDetail }>(`/api/projects/${project.id}/run`, { method: "POST" });
      poll = window.setInterval(() => loadProject(project.id).catch(() => undefined), 650);
      const data = await running; setProject(data.project);
    }
    catch (e) { setError((e as Error).message); await loadProject(project.id); } finally { setBusy(""); }
    if (poll) window.clearInterval(poll);
  }

  async function saveBaseline(baselineMinutes: number | null) {
    if (!project) return; setBusy("Saving baseline"); setError("");
    try { const data = await request<{ project: ProjectDetail }>(`/api/projects/${project.id}`, { method: "PATCH", headers: { "content-type": "application/json" }, body: JSON.stringify({ baselineMinutes }) }); setProject(data.project); }
    catch (e) { setError((e as Error).message); } finally { setBusy(""); }
  }

  async function decide(action: "approve" | "reject", selectedClaimId?: string, note?: string, durationSeconds?: number) {
    if (!project || !review) return; setBusy("Recording decision");
    try {
      const data = await request<{ project: ProjectDetail }>(`/api/projects/${project.id}/reviews/${review.id}`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ action, selectedClaimId, note, durationSeconds }) });
      setProject(data.project); setReview(null);
    } catch (e) { setError((e as Error).message); } finally { setBusy(""); }
  }

  async function approveAll() {
    if (!project) return;
    const open = project.workItems.filter(x => x.status === "open"), conflicts = open.filter(x => x.type === "metric_conflict").length;
    if (open.length === conflicts) { setError("Only conflicting figures are open. Choose a value for each one in the review queue."); return; }
    if (!window.confirm(`Approve ${open.length - conflicts} review item${open.length - conflicts === 1 ? "" : "s"}?${conflicts ? ` ${conflicts} conflicting figure${conflicts === 1 ? " needs" : "s need"} a value chosen and will stay open.` : ""}`)) return;
    setBusy("Approving review queue"); setError("");
    try {
      const data = await request<{ project: ProjectDetail }>(`/api/projects/${project.id}/reviews/approve-all`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ note: "Approved all open items from the review queue" }) });
      setProject(data.project);
    } catch (e) { setError((e as Error).message); } finally { setBusy(""); }
  }

  const activeIndex = Math.max(0, stages.findIndex(x => x[0] === project?.stage));
  const noise = project?.stats.evidence ? Math.round((1 - project.stats.cleanEvidence / project.stats.evidence) * 100) : 0;
  const activeWorker = workers[activeIndex];
  const activeTask = project ? [...project.metrics.events].reverse().find(event => event.stage === project.stage)?.message || activeWorker.description : "Preparing research workspace";

  return <div className="shell research-shell">
    <aside className="sidebar research-sidebar">
      <div className="research-brand"><div className="research-brand-mark">MI</div><h2>Living Market<br/>Intelligence</h2><small>RESEARCH. CONNECTED. CONTINUOUS.</small></div>
      <div className="research-nav-label">Research workflow</div>
      <nav className="research-nav"><a className="active" href="/">⌁ <span>Overview</span></a><a href={`/planner?project=${project?.id||""}`}>◇ <span>Research plan</span></a><a href={`/evidence?project=${project?.id||""}`}>▱ <span>Evidence collection</span></a><a href={`/survey?project=${project?.id||""}`}>☷ <span>Surveys · optional</span></a><a href={`/insights?project=${project?.id||""}`}>✦ <span>Analysis</span></a><a href={`/governance?project=${project?.id||""}`}>✓ <span>Human review</span>{project?.stats.openReviews ? <b>{project.stats.openReviews}</b> : null}</a><a href={`/studio?project=${project?.id||""}`}>▤ <span>Report delivery</span></a><a href={`/updates?project=${project?.id||""}`}>↻ <span>Monitoring</span></a></nav>
      <div className="research-sidebar-foot"><strong>Market research</strong><small>Single private workspace</small></div>
    </aside>
    <main className="research-main">
      <header className="topbar research-topbar"><div className="project-switcher"><small>ACTIVE RESEARCH PROJECT</small><select value={project?.id || ""} onChange={e => loadProject(e.target.value)}>{projects.map(p => <option key={p.id} value={p.id}>{p.name}</option>)}</select></div><div>{project?.stats.openReviews?<a className="top-pending" href={`/governance?project=${project.id}`}>{project.stats.openReviews} pending</a>:null}<button className="ghost" onClick={() => setShowNew(true)}>+ New project</button>{project?.report && <a className="button" href={`/projects/${project.id}/report`}>View report</a>}<span className="analyst-avatar">RA</span></div></header>
      {project&&<WorkflowRail active="/" projectId={project.id} counts={{surveys:project.stats.surveys,topics:project.stats.topics,sources:project.stats.sources,claims:project.stats.numericClaims,insights:project.insights.length,openReviews:project.stats.openReviews,published:project.stats.publications,monitors:project.stats.monitors}}/>}
      <div className="content research-content">
        {error && <div className="error"><span>!</span>{error}<button onClick={() => setError("")}>×</button></div>}
        {project?.stale && <div className="error"><span>!</span>{STALE_NOTICE}</div>}
        {project ? <>
          <div className="overview-intro"><div><div className="eyebrow">YOUR RESEARCH, IN PERSPECTIVE</div><h1>Research overview</h1><p>From market demand to trusted insights. Connected, reviewable and ready to refresh.</p></div>{project.report?<a className="ghost" href={`/studio?project=${project.id}`}>Continue in Report Studio →</a>:<button className="ghost" onClick={()=>setShowUpload(true)}>Continue research →</button>}</div>
          <section className="active-project-card"><div className="active-project-copy"><div className="eyebrow">ACTIVE RESEARCH PROJECT · {project.id.slice(0,8).toUpperCase()}</div><h2>{project.name}</h2><p>{project.objective}</p><div className="project-tags"><span>{project.geography}</span><span>{new Set(project.documents.map(x=>x.company)).size||"No"} companies</span><span>{project.documents.length} source documents</span></div></div><div className="status"><span className={`status-${project.status}`}>{project.status}</span><strong>{project.progress}%</strong><i><em style={{ width: `${project.progress}%` }} /></i><small>Research progress · updated {new Date(project.updated_at).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })}</small></div></section>
          <section className="overview-kpis"><Metric label="Reference sources" value={project.documents.length} detail="Annual reports and research files"/><Metric label="Research records" value={project.stats.cleanEvidence} detail={`Clean evidence passages · ${noise}% noise removed`}/><Metric label="Structured claims" value={project.stats.numericClaims} detail="Comparable measures"/><Metric label="Human decisions" value={project.stats.openReviews} detail={project.stats.openReviews?"Action required":"Queue clear"} warm={project.stats.openReviews>0}/></section>
          {project.stats.openReviews>0&&<section className="decision-callout"><div><small>YOUR NEXT DECISION</small><strong>{project.workItems.find(x=>x.status==="open")?.title}</strong><p>Human review keeps material claims and publication decisions trusted.</p></div><button className="button" onClick={()=>setReview(project.workItems.find(x=>x.status==="open")||null)}>Review now →</button></section>}
          <section className="panel pipeline-panel" id="pipeline">
            <div className="panel-title"><div><small>RESEARCH PIPELINE</small><h2>Annual reports → validated market intelligence</h2></div><button className="button" onClick={run} disabled={Boolean(busy) || !project.documents.length}>{project.status === "draft" ? "Start pipeline" : "Rerun pipeline"}</button></div>
            {project.status === "running" && <div className="agent-presence"><AgentGlyph/><div><small>{activeWorker.name} is working</small><strong>{activeTask}</strong></div><span className="agent-pulse" aria-hidden="true"><i/><i/><i/></span></div>}
            <div className="pipeline">{stages.map((s, i) => <div className={`stage ${i < activeIndex ? "done" : i === activeIndex ? "active" : ""}`} key={s[0]}><span className="num">{i < activeIndex ? "✓" : `0${i + 1}`}</span><strong>{s[1]}</strong><small>{s[2]}</small></div>)}</div>
            <details className="pipeline-explainer" open={project.status === "running" || project.status === "review"}>
              <summary><span>What runs at each stage</span><small>{project.metrics.analyst ? `Current analyst: ${project.metrics.analyst}` : "Deterministic by default · LLM used only for analysis"}</small></summary>
              <div className="orchestrator-note"><span>ORCHESTRATOR</span><p>Runs these workers in sequence, records stage timing, retries configured analysis models, and stops at the human checkpoint when judgement is required.</p></div>
              <div className="worker-grid">{workers.map((worker, i) => {
                const status = i < activeIndex || project.status === "complete" ? "complete" : i === activeIndex ? (project.status === "review" ? "waiting" : "running") : "queued";
                const analyst = i === 3 && project.analyst ? project.analyst : worker.name;
                const progress = status === "complete" ? 100 : status === "waiting" ? 88 : status === "running" ? 64 : 0;
                return <article className={`worker ${status}`} key={worker.name}><div><span className="worker-index">0{i + 1}</span><span className="worker-status">{status}</span></div><h3>{analyst}</h3><b>{worker.kind}</b>{status==="running"?<div className="worker-task"><AgentGlyph compact/><span><small>Current task</small>{activeTask}</span></div>:<p>{worker.description}</p>}<div className="worker-progress"><i style={{ width: `${progress}%` }} /></div><small>OUTPUT · {worker.output}</small></article>;
              })}</div>
              <div className="activity-head"><strong>Live activity</strong><span>Operational trace · newest first</span></div>
              <div className="activity-stream">{project.metrics.events.length ? [...project.metrics.events].reverse().slice(0, 10).map(event => <div className={`activity-event ${event.kind}`} key={event.id}><time>{new Date(event.at).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit", second: "2-digit" })}</time><span>{event.stage}</span><p>{event.message}</p></div>) : <div className="activity-empty">Start the pipeline to see extraction, validation and analyst activity here.</div>}</div>
              <p className="pipeline-privacy">Only the analysis stage can call an external model. PDF extraction, cleaning, validation, review decisions and report generation run locally.</p>
            </details>
          </section>
          <RunMetricsCard project={project} busy={Boolean(busy)} onSaveBaseline={saveBaseline} />
          <div className="grid">
            <section className="panel sources"><div className="panel-title"><div><small>SOURCE REGISTER</small><h2>Annual reports</h2></div><button className="ghost" onClick={() => setShowUpload(true)}>+ Upload PDF</button></div>{project.documents.length ? <div className="source-list">{project.documents.map(doc => <div className="source" key={doc.id}><div className="doc-icon">PDF</div><div><strong>{doc.company} · {doc.year}</strong><span>{doc.filename}</span></div><div className="source-stats"><strong>{doc.pages}</strong><small>pages</small></div><div className="source-stats"><strong>{Math.round(doc.characters / 1000)}k</strong><small>characters</small></div></div>)}</div> : <Empty title="No annual reports yet" text="Upload searchable PDF annual reports to begin the evidence pipeline." action="Upload first report" onClick={() => setShowUpload(true)} />}</section>
            <section className="panel reviews"><div className="panel-title"><div><small className="warm">HUMAN CHECKPOINT</small><h2>Review queue</h2></div>{project.stats.openReviews > 0 ? <div className="review-tools"><span className="pill">{project.stats.openReviews} OPEN</span><button className="approve-all" onClick={approveAll} disabled={Boolean(busy)}>Approve all ✓</button></div> : <span className="pill">0 OPEN</span>}</div>{project.workItems.filter(x => x.status === "open").length ? project.workItems.filter(x => x.status === "open").map(item => <button className="review-row" onClick={() => setReview(item)} key={item.id}><span className={`priority ${item.priority}`}>{item.priority}</span><div><strong>{item.title}</strong><small>{item.description}</small></div><b>→</b></button>) : <Empty title="No decisions waiting" text={project.status === "complete" ? "All review items are resolved." : "Run the pipeline to identify material exceptions."} />}{project.workItems.filter(x => x.status !== "open").map(item => <div className="review-row resolved" key={item.id}><span className="priority">{item.status}</span><div><strong>{item.title}</strong><small>{resolutionText(item)}</small></div></div>)}</section>
          </div>
          <section className="panel insights"><div className="panel-title"><div><small>ANALYSIS OUTPUT</small><h2>Evidence-backed insights</h2></div><span className="confidence">{project.analyst ? `Written by: ${project.analyst} · ` : ""}{project.insights.length} findings</span></div>{project.insights.length ? <div className="insight-grid">{project.insights.map(x => <article key={x.id}><div><span>{x.category}</span><b>{Math.round(x.confidence * 100)}% confidence</b></div><h3>{x.title}</h3><p>{x.body}</p><small>{x.evidence_ids.length} source passage{x.evidence_ids.length === 1 ? "" : "s"}</small></article>)}</div> : <Empty title="Analysis has not run" text="The pipeline will synthesize financial, competitive, segment, demand, risk and opportunity signals." />}</section>
          {project.report && <section className="panel report"><div className="report-mark">▤</div><div><small>DELIVERABLE READY</small><h2>{project.name}</h2><p>Visual report with KPI comparison, charts, caveats and review record. Save it as PDF from the report page; Markdown export is also available.</p></div><a className="ghost" href={`/api/projects/${project.id}/report?download=1`}>Markdown ↓</a><a className="button" href={`/projects/${project.id}/report`}>Open visual report ↗</a></section>}
        </> : <div className="loading">Loading workspace…</div>}
      </div>
    </main>
    {showNew && <Modal title="New research project" onClose={() => projects.length && setShowNew(false)}><form onSubmit={createProject}><label>Project name<input name="name" required placeholder="European automotive outlook" /></label><label>Research objective<textarea name="objective" required placeholder="Compare competitive position, financial performance, segments, demand signals, risks and opportunities." /></label><label>Geography<input name="geography" required defaultValue="Europe" /></label><button className="button wide" disabled={Boolean(busy)}>{busy || "Create project"}</button></form></Modal>}
    {showUpload && <Modal title="Upload annual report" onClose={() => setShowUpload(false)}><form onSubmit={upload}><label className="file">Annual report PDF<input name="file" type="file" accept="application/pdf" required onChange={prefillFromFile} /><span>Searchable PDF · max 40 MB</span></label><label>Company<input name="company" required placeholder="BMW Group" /></label><label>Reporting year<input name="year" type="number" min="1990" max="2027" placeholder="Read from the PDF if left blank" /></label><button className="button wide" disabled={Boolean(busy)}>{busy || "Extract and add source"}</button></form></Modal>}
    {review && <ReviewModal key={review.id} item={review} busy={busy} onClose={() => setReview(null)} onDecide={decide} />}
    {busy && <div className="busy"><AgentGlyph compact/><strong>{busy}</strong><small>{project?.status==="running"?activeTask:"Working on your request…"}</small></div>}
  </div>;
}

// Prefills company and year from names like "BMW_Group_Synthetic_Annual_Report_2025.pdf" or "JLR_FY2024.pdf"; both stay editable, and the server cross-checks the year against the PDF.
function prefillFromFile(event: React.ChangeEvent<HTMLInputElement>) {
  const file = event.currentTarget.files?.[0], form = event.currentTarget.form; if (!file || !form) return;
  const base = file.name.replace(/\.pdf$/i, "").replace(/_/g, " ");
  const company = base.split(/\s+(?:Group|AG|plc|Synthetic|Annual|Report|FY)\b|\s+(?:19|20)\d{2}|\s*FY(?:19|20)\d{2}/i)[0].trim();
  const year = base.match(/(?:19|20)\d{2}(?!.*(?:19|20)\d{2})/)?.[0];
  const companyInput = form.elements.namedItem("company") as HTMLInputElement, yearInput = form.elements.namedItem("year") as HTMLInputElement;
  if (company && !companyInput.value) companyInput.value = company;
  if (year) yearInput.value = year;
}
function Metric({ label, value, detail, warm = false }: { label: string; value: number; detail: string; warm?: boolean }) { return <article className="metric"><span>{label}</span><strong>{value}</strong><small className={warm ? "warm" : ""}>{detail}</small></article>; }
function Empty({ title, text, action, onClick }: { title: string; text: string; action?: string; onClick?: () => void }) { return <div className="empty"><span>◇</span><strong>{title}</strong><p>{text}</p>{action && <button className="ghost" onClick={onClick}>{action}</button>}</div>; }
function AgentGlyph({compact=false}:{compact?:boolean}) { return <span className={`agent-glyph ${compact?"compact":""}`} aria-hidden="true"><i className="agent-antenna"/><span className="agent-face"><i/><i/></span><b/></span>; }
function Modal({ title, children, onClose }: { title: string; children: React.ReactNode; onClose: () => void }) { return <div className="modal-bg" onMouseDown={e => e.target === e.currentTarget && onClose()}><div className="modal"><div className="modal-head"><h2>{title}</h2><button onClick={onClose}>×</button></div>{children}</div></div>; }
function ReviewModal({ item, busy, onClose, onDecide }: { item: WorkItem; busy: string; onClose: () => void; onDecide: (action: "approve" | "reject", claim?: string, note?: string, durationSeconds?: number) => void }) {
  const [openedAt] = useState(() => Date.now()); const elapsed = () => (Date.now() - openedAt) / 1000;
  const options = (item.payload.options || []) as Array<{ id: string; metric: string; value: number; unit: string; year: number }>;
  const [selected, setSelected] = useState(""); const [note, setNote] = useState("");
  return <Modal title="Review evidence" onClose={onClose}><div className="review-detail"><span className={`priority ${item.priority}`}>{item.priority} priority</span><h3>{item.title}</h3><p>{item.description}</p>{options.length > 0 && <div className="choices">{options.map(option => <button className={selected === option.id ? "selected" : ""} onClick={() => setSelected(option.id)} key={option.id}><strong>{option.value} {option.unit}</strong><span>{option.metric} · {option.year}</span></button>)}</div>}<label>Reviewer note<textarea value={note} onChange={e => setNote(e.target.value)} placeholder="Record the rationale for the audit trail…" /></label><div className="decision-actions"><button className="ghost" disabled={Boolean(busy)} onClick={() => onDecide("reject", selected, note, elapsed())}>Reject / exclude</button><button className="button" disabled={Boolean(busy) || (options.length > 0 && !selected)} title={options.length > 0 && !selected ? "Choose the value to use first" : undefined} onClick={() => onDecide("approve", selected, note, elapsed())}>Approve and continue →</button></div></div></Modal>;
}
