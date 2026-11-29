"use client";

import { FormEvent } from "react";
import { formatDuration, share } from "@/lib/metrics";
import { gapLines } from "@/lib/themes";
import type { ProjectDetail } from "@/lib/types";

export default function RunMetricsCard({ project, busy, onSaveBaseline }: { project: ProjectDetail; busy: boolean; onSaveBaseline: (minutes: number | null) => void }) {
  const m = project.metrics;
  function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const value = String(new FormData(event.currentTarget).get("baseline") || "").trim();
    onSaveBaseline(value ? Number(value) : null);
  }
  const savedNote = m.savedMs !== null ? "Baseline minus pipeline and reviewer time" : m.baselineMinutes === null ? "Enter a manual baseline below" : "Shown once the report is complete";
  const rows: Array<[string, string]> = [
    ["Documents", String(m.documents)], ["Evidence passages (clean)", String(m.passages)], ["Numeric claims", String(m.claims)],
    ["Conflicts found", String(m.conflicts)],
    ["Review items approved / rejected", `${m.approved} / ${m.rejected}${m.open ? ` · ${m.open} open` : ""}${m.carriedOver ? ` · ${m.carriedOver} carried over` : ""}`],
    ["Insights with valid evidence links", share(m.traceableInsights, m.insights)],
    ["LLM insights dropped for invalid citations", m.droppedInsights === null ? "n/a (offline analyst)" : `${m.droppedInsights}${m.removedCitations ? ` · ${m.removedCitations} invalid citation ids removed` : ""}`],
    ["Analyst", m.analyst || "—"],
    ["Evidence gaps", gapLines(m.gaps).join(" ") || "None"],
  ];
  return <section className="panel run-metrics">
    <div className="panel-title"><div><small>RUN METRICS</small><h2>Speed, quality and oversight</h2></div></div>
    {m.recorded ? <>
      <div className="headline">
        <article><span>Pipeline time</span><strong>{formatDuration(m.pipelineMs)}</strong><small>Excludes upload and waiting for review</small></article>
        <article><span>Reviewer time</span><strong>{formatDuration(m.reviewMs)}</strong><small>{m.untimedDecisions ? `${m.untimedDecisions} decision(s) not timed` : "Time review windows were open"}</small></article>
        <article className="saved"><span>Time saved</span><strong>{formatDuration(m.savedMs)}</strong><small>{savedNote}</small></article>
      </div>
      <div className="metric-tables">
        <table><tbody>{m.stages.map(s => <tr key={s.stage}><th>{s.label}</th><td>{formatDuration(s.ms)}</td></tr>)}</tbody></table>
        <table><tbody>{rows.map(([label, value]) => <tr key={label}><th>{label}</th><td>{value}</td></tr>)}</tbody></table>
      </div>
    </> : <p className="metric-note">{project.status === "draft" ? "Start the pipeline to record metrics." : "Rerun the pipeline to record metrics."}</p>}
    <form className="baseline" onSubmit={save} key={`${project.id}-${m.baselineMinutes}`}>
      <label>Manual baseline: minutes to produce the same comparison by hand<input name="baseline" type="number" min="1" max="100000" step="any" defaultValue={m.baselineMinutes ?? ""} placeholder="e.g. your own timed run" /></label>
      <button className="ghost" disabled={busy}>Save baseline</button>
    </form>
  </section>;
}
