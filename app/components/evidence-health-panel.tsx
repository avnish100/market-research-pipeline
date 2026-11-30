"use client";

import { useState } from "react";
import { BrainCircuit, RefreshCw, ShieldCheck, TriangleAlert } from "lucide-react";
import type { EvidenceHealth } from "@/lib/evidence-health";

async function rescore(projectId: string) {
  const response = await fetch(`/api/projects/${projectId}/evidence-health`, { method: "POST" });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(data.error || `Scoring failed (HTTP ${response.status}).`);
  return data as EvidenceHealth;
}

const tone = (score: number) => score >= 75 ? "good" : score >= 55 ? "fair" : "poor";

export default function EvidenceHealthPanel({ projectId, initial }: { projectId: string; initial: EvidenceHealth }) {
  const [health, setHealth] = useState(initial), [busy, setBusy] = useState(false), [error, setError] = useState("");
  async function run() {
    setBusy(true); setError("");
    try { setHealth(await rescore(projectId)); }
    catch (reason) { setError(reason instanceof Error ? reason.message : "Scoring failed"); }
    finally { setBusy(false); }
  }
  const metrics = health.run ? [
    ["Overall", health.run.overall_score], ["Quality", health.run.quality_score], ["Relevance", health.run.relevance_score],
    ["Completeness", health.run.completeness_score], ["Freshness", health.run.freshness_score], ["Coverage", health.run.coverage_score],
  ] as const : [];
  return <section className="health-panel">
    <div className="health-head">
      <div className="health-title"><span><ShieldCheck size={18}/></span><div><small>CONTINUOUS CONTROL</small><h2>Evidence health</h2><p>Scores every source, tracks completeness and keeps knowledge gaps open until the evidence changes.</p></div></div>
      <div className="health-actions">
        {health.run&&<span className={`health-method ${health.run.method}`}>{health.run.method === "decisions" ? "OpenAI Decisions · gpt-6-luna" : "Deterministic fallback"}</span>}
        <button className="research-button" onClick={run} disabled={busy}><RefreshCw size={13}/>{busy ? "Scoring…" : health.run ? "Rescore now" : "Score evidence"}</button>
      </div>
    </div>
    {busy&&<div className="health-running"><div className="health-bot"><BrainCircuit size={18}/><i/><i/><i/></div><div><strong>Evidence controller is running</strong><span>Evaluating source rubrics, coverage and unresolved gaps…</span></div></div>}
    {error&&<div className="module-alert">{error}</div>}
    {!health.run&&!busy?<div className="health-empty"><BrainCircuit/><div><strong>No evidence-health baseline yet</strong><span>Run the first assessment to create source scores and a persistent knowledge-gap register.</span></div></div>:health.run&&<>
      <div className="health-metrics">{metrics.map(([label,score])=><article key={label} className={tone(score)}><span>{label}</span><strong>{Math.round(score)}</strong><i><b style={{width:`${score}%`}}/></i></article>)}</div>
      <div className="health-meta"><span>{health.run.source_count} sources scored</span><span>{health.gaps.length} open gaps</span><span>Last scored {new Date(health.run.created_at).toLocaleString()}</span>{health.run.summary.fallbackReason ? <span className="health-fallback">Fallback: {String(health.run.summary.fallbackReason)}</span> : null}</div>
      <div className="health-grid">
        <div className="health-block"><div className="health-block-head"><div><h3>Source scorecard</h3><p>Semantic rubric scores plus deterministic freshness and approval controls.</p></div></div>
          {health.sources.length?<div className="health-sources">{health.sources.map(source=><article key={source.source_id}>
            <div className="health-source-name"><span className={`score-orb ${tone(source.overall_score)}`}>{Math.round(source.overall_score)}</span><div><strong>{source.title}</strong><small>{source.kind.toUpperCase()} · {source.company || "Unassigned"} · {Math.round(source.confidence*100)}% assessment confidence</small></div></div>
            <div className="health-dimensions"><span>Q <b>{Math.round(source.quality_score)}</b></span><span>R <b>{Math.round(source.relevance_score)}</b></span><span>C <b>{Math.round(source.completeness_score)}</b></span><span>F <b>{Math.round(source.freshness_score)}</b></span></div>
            <span className={`tag ${source.status === "approved" ? "ok" : "warn"}`}>{source.status}</span>
          </article>)}</div>:<div className="health-none">No sources are available to score.</div>}
        </div>
        <div className="health-block"><div className="health-block-head"><div><h3>Knowledge-gap register</h3><p>Flags persist across runs and resolve only when the underlying condition clears.</p></div></div>
          {health.gaps.length?<div className="gap-list">{health.gaps.map(gap=><article key={gap.id}><TriangleAlert size={15}/><div><div><span className={`gap-severity ${gap.severity}`}>{gap.severity}</span><b>{gap.topic}</b><em>{gap.dimension}</em></div><p>{gap.description}</p>{gap.missing_entities.length>0&&<small>{gap.missing_entities.join(" · ")}</small>}</div></article>)}</div>:<div className="health-none"><ShieldCheck size={20}/> No open gaps in the current assessment.</div>}
        </div>
      </div>
    </>}
  </section>;
}
