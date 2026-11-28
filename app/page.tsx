"use client";

import { FormEvent, useCallback, useEffect, useState } from "react";
import type { Project, ProjectDetail, WorkItem } from "@/lib/types";
import RunMetricsCard from "./run-metrics";

const stages = [
  ["collect", "Collect", "PDF extraction"], ["clean", "Clean", "Noise & duplicates"],
  ["validate", "Validate", "Claims & figures"], ["analyze", "Analyse", "Themes & deltas"],
  ["structure", "Review", "Human checkpoint"], ["deliver", "Deliver", "Report & record"],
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
  }, []);
  const load = useCallback(async () => {
    const data = await request<{ projects: Project[] }>("/api/projects"); setProjects(data.projects);
    if (data.projects[0]) await loadProject(data.projects[0].id); else setShowNew(true);
  }, [loadProject]);
  useEffect(() => { load().catch(e => setError(e.message)); }, [load]);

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
    try { const data = await request<{ project: ProjectDetail }>(`/api/projects/${project.id}/run`, { method: "POST" }); setProject(data.project); }
    catch (e) { setError((e as Error).message); await loadProject(project.id); } finally { setBusy(""); }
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

  const activeIndex = Math.max(0, stages.findIndex(x => x[0] === project?.stage));
  const noise = project?.stats.evidence ? Math.round((1 - project.stats.cleanEvidence / project.stats.evidence) * 100) : 0;

  return <div className="shell">
    <aside className="sidebar">
      <div className="brand"><span>A</span> AXON</div>
      <nav><p>Workspace</p><button className="active">⌁ <span>Research runs</span></button><button>▱ <span>Source library</span></button><button>✓ <span>Review queue</span>{project?.stats.openReviews ? <b>{project.stats.openReviews}</b> : null}</button><button>▤ <span>Deliverables</span></button></nav>
      <div className="side-bottom"><small>LOCAL WORKSPACE</small><strong>Private by default</strong><p>Documents remain on this machine.</p></div>
    </aside>
    <main>
      <header className="topbar"><select value={project?.id || ""} onChange={e => loadProject(e.target.value)}>{projects.map(p => <option key={p.id} value={p.id}>{p.name}</option>)}</select><div><button className="ghost" onClick={() => setShowNew(true)}>+ New project</button>{project?.report && <a className="button" href={`/projects/${project.id}/report`}>Open report ↗</a>}</div></header>
      <div className="content">
        {error && <div className="error"><span>!</span>{error}<button onClick={() => setError("")}>×</button></div>}
        {project ? <>
          <section className="run-head"><div><div className="eyebrow">RUN {project.id.slice(0, 8).toUpperCase()} · {project.geography}</div><h1>{project.name}</h1><p>{project.objective}</p></div><div className="status"><span className={`status-${project.status}`}>{project.status}</span><strong>{project.progress}%</strong><i><em style={{ width: `${project.progress}%` }} /></i><small>Updated {new Date(project.updated_at).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })}</small></div></section>
          <section className="panel pipeline-panel"><div className="panel-title"><div><small>RESEARCH PIPELINE</small><h2>Annual reports → validated market intelligence</h2></div><button className="button" onClick={run} disabled={Boolean(busy) || !project.documents.length}>{project.status === "draft" ? "Start pipeline" : "Rerun pipeline"}</button></div><div className="pipeline">{stages.map((s, i) => <div className={`stage ${i < activeIndex ? "done" : i === activeIndex ? "active" : ""}`} key={s[0]}><span className="num">{i < activeIndex ? "✓" : `0${i + 1}`}</span><strong>{s[1]}</strong><small>{s[2]}</small></div>)}</div></section>
          <section className="metrics"><Metric label="Sources ingested" value={project.documents.length} detail={`${new Set(project.documents.map(x => x.company)).size} companies`} /><Metric label="Evidence passages" value={project.stats.cleanEvidence} detail={`${noise}% noise removed`} /><Metric label="Numeric claims" value={project.stats.numericClaims} detail="Traceable to evidence" /><Metric label="Review items" value={project.stats.openReviews} detail={project.stats.openReviews ? "Human action required" : "Nothing outstanding"} warm={project.stats.openReviews > 0} /></section>
          <RunMetricsCard project={project} busy={Boolean(busy)} onSaveBaseline={saveBaseline} />
          <div className="grid">
            <section className="panel sources"><div className="panel-title"><div><small>SOURCE REGISTER</small><h2>Annual reports</h2></div><button className="ghost" onClick={() => setShowUpload(true)}>+ Upload PDF</button></div>{project.documents.length ? <div className="source-list">{project.documents.map(doc => <div className="source" key={doc.id}><div className="doc-icon">PDF</div><div><strong>{doc.company} · {doc.year}</strong><span>{doc.filename}</span></div><div className="source-stats"><strong>{doc.pages}</strong><small>pages</small></div><div className="source-stats"><strong>{Math.round(doc.characters / 1000)}k</strong><small>characters</small></div></div>)}</div> : <Empty title="No annual reports yet" text="Upload searchable PDF annual reports to begin the evidence pipeline." action="Upload first report" onClick={() => setShowUpload(true)} />}</section>
            <section className="panel reviews"><div className="panel-title"><div><small className="warm">HUMAN CHECKPOINT</small><h2>Review queue</h2></div><span className="pill">{project.stats.openReviews} OPEN</span></div>{project.workItems.filter(x => x.status === "open").length ? project.workItems.filter(x => x.status === "open").map(item => <button className="review-row" onClick={() => setReview(item)} key={item.id}><span className={`priority ${item.priority}`}>{item.priority}</span><div><strong>{item.title}</strong><small>{item.description}</small></div><b>→</b></button>) : <Empty title="No decisions waiting" text={project.status === "complete" ? "All review items are resolved." : "Run the pipeline to identify material exceptions."} />}{project.workItems.filter(x => x.status !== "open").map(item => <div className="review-row resolved" key={item.id}><span className="priority">{item.status}</span><div><strong>{item.title}</strong><small>{resolutionText(item)}</small></div></div>)}</section>
          </div>
          <section className="panel insights"><div className="panel-title"><div><small>ANALYSIS OUTPUT</small><h2>Evidence-backed insights</h2></div><span className="confidence">{project.analyst ? `Written by: ${project.analyst} · ` : ""}{project.insights.length} findings</span></div>{project.insights.length ? <div className="insight-grid">{project.insights.map(x => <article key={x.id}><div><span>{x.category}</span><b>{Math.round(x.confidence * 100)}% confidence</b></div><h3>{x.title}</h3><p>{x.body}</p><small>{x.evidence_ids.length} source passage{x.evidence_ids.length === 1 ? "" : "s"}</small></article>)}</div> : <Empty title="Analysis has not run" text="The pipeline will synthesize financial, competitive, segment, demand, risk and opportunity signals." />}</section>
          {project.report && <section className="panel report"><div className="report-mark">▤</div><div><small>DELIVERABLE READY</small><h2>{project.name}</h2><p>Visual report with KPI comparison, charts, caveats and review record. Save it as PDF from the report page; Markdown export is also available.</p></div><a className="ghost" href={`/api/projects/${project.id}/report?download=1`}>Markdown ↓</a><a className="button" href={`/projects/${project.id}/report`}>Open visual report ↗</a></section>}
        </> : <div className="loading">Loading workspace…</div>}
      </div>
    </main>
    {showNew && <Modal title="New research project" onClose={() => projects.length && setShowNew(false)}><form onSubmit={createProject}><label>Project name<input name="name" required placeholder="European automotive outlook" /></label><label>Research objective<textarea name="objective" required placeholder="Compare competitive position, financial performance, segments, demand signals, risks and opportunities." /></label><label>Geography<input name="geography" required defaultValue="Europe" /></label><button className="button wide" disabled={Boolean(busy)}>{busy || "Create project"}</button></form></Modal>}
    {showUpload && <Modal title="Upload annual report" onClose={() => setShowUpload(false)}><form onSubmit={upload}><label className="file">Annual report PDF<input name="file" type="file" accept="application/pdf" required onChange={prefillFromFile} /><span>Searchable PDF · max 40 MB</span></label><label>Company<input name="company" required placeholder="BMW Group" /></label><label>Reporting year<input name="year" type="number" min="1990" max="2027" placeholder="Read from the PDF if left blank" /></label><button className="button wide" disabled={Boolean(busy)}>{busy || "Extract and add source"}</button></form></Modal>}
    {review && <ReviewModal key={review.id} item={review} busy={busy} onClose={() => setReview(null)} onDecide={decide} />}
    {busy && <div className="busy"><span className="spinner" /><strong>{busy}</strong><small>This may take a moment for large reports.</small></div>}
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
function resolutionText(item: WorkItem) {
  const decision = item.decision as { selectedClaimId?: string; note?: string; carriedOver?: boolean } | null;
  const chosen = ((item.payload.options || []) as Array<{ id: string; value: number; unit: string }>).find(x => x.id === decision?.selectedClaimId);
  return [item.status === "approved" && chosen ? `Using ${chosen.value} ${chosen.unit}` : "", decision?.note, decision?.carriedOver ? "Carried over from an earlier review" : ""].filter(Boolean).join(" · ") || "Decision recorded";
}
function Metric({ label, value, detail, warm = false }: { label: string; value: number; detail: string; warm?: boolean }) { return <article className="metric"><span>{label}</span><strong>{value}</strong><small className={warm ? "warm" : ""}>{detail}</small></article>; }
function Empty({ title, text, action, onClick }: { title: string; text: string; action?: string; onClick?: () => void }) { return <div className="empty"><span>◇</span><strong>{title}</strong><p>{text}</p>{action && <button className="ghost" onClick={onClick}>{action}</button>}</div>; }
function Modal({ title, children, onClose }: { title: string; children: React.ReactNode; onClose: () => void }) { return <div className="modal-bg" onMouseDown={e => e.target === e.currentTarget && onClose()}><div className="modal"><div className="modal-head"><h2>{title}</h2><button onClick={onClose}>×</button></div>{children}</div></div>; }
function ReviewModal({ item, busy, onClose, onDecide }: { item: WorkItem; busy: string; onClose: () => void; onDecide: (action: "approve" | "reject", claim?: string, note?: string, durationSeconds?: number) => void }) {
  const [openedAt] = useState(() => Date.now()); const elapsed = () => (Date.now() - openedAt) / 1000;
  const options = (item.payload.options || []) as Array<{ id: string; metric: string; value: number; unit: string; year: number }>;
  const [selected, setSelected] = useState(options[0]?.id || ""); const [note, setNote] = useState("");
  return <Modal title="Review evidence" onClose={onClose}><div className="review-detail"><span className={`priority ${item.priority}`}>{item.priority} priority</span><h3>{item.title}</h3><p>{item.description}</p>{options.length > 0 && <div className="choices">{options.map(option => <button className={selected === option.id ? "selected" : ""} onClick={() => setSelected(option.id)} key={option.id}><strong>{option.value} {option.unit}</strong><span>{option.metric} · {option.year}</span></button>)}</div>}<label>Reviewer note<textarea value={note} onChange={e => setNote(e.target.value)} placeholder="Record the rationale for the audit trail…" /></label><div className="decision-actions"><button className="ghost" disabled={Boolean(busy)} onClick={() => onDecide("reject", selected, note, elapsed())}>Reject / exclude</button><button className="button" disabled={Boolean(busy)} onClick={() => onDecide("approve", selected, note, elapsed())}>Approve and continue →</button></div></div></Modal>;
}
