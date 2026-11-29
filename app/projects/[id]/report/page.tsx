import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { connection } from "next/server";
import { formatKpi } from "@/lib/kpis";
import { formatDuration } from "@/lib/metrics";
import { buildReportData, type Bar, type KpiCell, type SourceRef } from "@/lib/report-data";
import PrintButton from "./print-button";

type Props = { params: Promise<{ id: string }> };

// Chart colours: one green hue, light → dark for the earlier → later year (validated as an ordinal pair).
const EARLIER = "#8db8a0", LATER = "#2f6b4f";

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  await connection();
  const data = buildReportData((await params).id);
  // The title is also the default file name when the page is saved as PDF.
  return { title: data ? `${data.project.name} — market research report` : "Report not found" };
}

export default async function ReportPage({ params }: Props) {
  await connection(); // Always read the latest decisions; never serve a cached render.
  const data = buildReportData((await params).id);
  if (!data) notFound();
  const { project, years } = data;
  const span = years.length > 1 ? `FY${years[0]}–FY${years[years.length - 1]}` : `FY${years[0] ?? "—"}`;

  return <div className="rp">
    <nav className="rp-actions">
      <a className="ghost" href="/">← Back to workspace</a>
      <div><a className="ghost" href={`/api/projects/${project.id}/report?download=1`}>Download Markdown</a><PrintButton /></div>
    </nav>

    <header className="rp-head rp-block">
      <div className="eyebrow">MARKET RESEARCH REPORT · {project.geography.toUpperCase()}</div>
      <h1>{project.name}</h1>
      <p className="rp-objective">{project.objective}</p>
      <div className="rp-meta">
        <span>Generated {new Date(data.generatedAt).toLocaleDateString("en-GB", { dateStyle: "long" })}</span>
        <span>{data.companies.length} companies · {data.tables.length ? `${span}` : ""}</span>
        <span>Insights: {project.analyst || "—"}</span>
        {data.humanValidated ? <b className="rp-badge ok">✓ Human-validated</b> : data.stale ? <b className="rp-badge draft">Out of date · rerun needed</b> : <b className="rp-badge draft">Draft · {data.openReviews} review item{data.openReviews === 1 ? "" : "s"} open</b>}
      </div>
    </header>

    {data.stale ? <div className="rp-banner">Sources were added after the last pipeline run, so they are not in this report yet. Rerun the pipeline to include them.</div>
      : !data.humanValidated && <div className="rp-banner">This report is a draft. Figures with open review items are not final until a reviewer resolves them in the workspace.</div>}

    <section className="rp-cards rp-block">
      {data.cards.map(card => <article key={card.company}>
        <h3>{card.company} <small>FY{card.year}</small></h3>
        {card.figures.map(f => <div key={f.kpi.key}><span>{f.kpi.label}{f.kpi.derived ? " (derived)" : ""}</span>
          <strong>{formatKpi(f.value, f.kpi.unit, card.currency)}{f.validated && <i className="rp-check" title="Reviewer-validated">✓</i>}</strong>
          <small>{f.value === null ? "Not reported" : f.change ? `${f.change} vs FY${card.year - 1}` : ""}</small></div>)}
      </article>)}
    </section>

    {data.charts && <section className="rp-charts">
      <figure className="rp-block">
        <figcaption><strong>Revenue growth, FY{data.charts.to} vs FY{data.charts.from}</strong><span>Year-on-year change in each company&apos;s reporting currency</span></figcaption>
        <BarChart rows={data.charts.growth.map(b => ({ company: b.company, bars: [{ value: b.value, color: LATER, label: b.value === null ? undefined : signed(b.value), title: barTitle(b) }], empty: b.note }))} />
      </figure>
      <figure className="rp-block">
        <figcaption><strong>BEV share of deliveries</strong><span>Derived: BEV deliveries ÷ deliveries</span></figcaption>
        <div className="rp-legend"><span><i style={{ background: EARLIER }} />FY{data.charts.from}</span><span><i style={{ background: LATER }} />FY{data.charts.to}</span></div>
        <BarChart rows={data.charts.bevShare.map(row => {
          const a = row.values[data.charts!.from], b = row.values[data.charts!.to];
          return { company: row.company, empty: a === null && b === null ? "Not reported" : undefined, bars: [
            { value: a, color: EARLIER, title: `${row.company} FY${data.charts!.from}: ${a === null ? "not reported" : `${a.toFixed(1)}%`}` },
            { value: b, color: LATER, label: b === null ? undefined : `${b.toFixed(1)}%`, title: `${row.company} FY${data.charts!.to}: ${b === null ? "not reported" : `${b.toFixed(1)}%`}` },
          ] };
        })} />
      </figure>
    </section>}

    <section className="rp-section">
      <h2>Comparison table</h2>
      <p className="rp-lede">Figures read from each annual report. <i className="rp-check">✓</i> marks a figure a reviewer chose between conflicting statements in the source.</p>
      <table className="rp-table">
        <thead><tr><th>Company</th><th>Metric</th>{years.map(y => <th key={y} className="num">FY{y}</th>)}{years.length > 1 && <th className="num">Change</th>}<th>Definition</th></tr></thead>
        {data.tables.map(t => <tbody key={t.company}>{t.rows.map((row, i) => {
          const definition = [...years].reverse().map(y => row.cells[y].definition).find(Boolean);
          return <tr key={row.kpi.key} className={i === 0 ? "first" : ""}>
            {i === 0 && <th rowSpan={t.rows.length} className="company">{t.company}{t.currency && <small>{t.currency} reporting</small>}</th>}
            <td>{row.kpi.label}</td>
            {years.map(y => <td key={y} className="num"><Cell cell={row.cells[y]} unit={row.kpi.unit} currency={t.currency} /></td>)}
            {years.length > 1 && <td className="num muted">{row.change ?? "—"}</td>}
            <td className="muted small">{definition || "—"}</td>
          </tr>;
        })}</tbody>)}
      </table>
    </section>

    {data.caveats.length > 0 && <aside className="rp-caveats rp-block">
      <h2>Comparability caveats</h2>
      <ul>{data.caveats.map(c => <li key={c}>{c}</li>)}</ul>
    </aside>}

    <section className="rp-section">
      <h2>Insights by theme</h2>
      {data.themes.length ? data.themes.map(group => <div key={group.theme} className="rp-theme">
        <h3>{group.theme}</h3>
        <div className="rp-insights">{group.insights.map(insight => <article key={insight.title} className="rp-block">
          <h4>{insight.title}</h4>
          <p>{insight.body}</p>
          {insight.corrections.length > 0 && <p className="rp-banner"><strong>Reviewer correction:</strong> {insight.corrections.join("; ")}.</p>}
          <div className="rp-chips">{insight.sources.map((s, i) => <Chip key={i} source={s} />)}<small>Model confidence {Math.round(insight.confidence * 100)}%</small></div>
        </article>)}</div>
      </div>) : <p className="rp-lede">No insights were produced for this run.</p>}
    </section>

    <section className="rp-section rp-block">
      <h2>Review record</h2>
      <div className="rp-metrics">
        <div><span>Pipeline time</span><strong>{formatDuration(data.metrics.pipelineMs)}</strong></div>
        <div><span>Reviewer time</span><strong>{formatDuration(data.metrics.reviewMs)}</strong></div>
        <div><span>Manual baseline</span><strong>{data.metrics.baselineMinutes === null ? "Not entered" : formatDuration(data.metrics.baselineMinutes * 60_000)}</strong></div>
        <div><span>Time saved</span><strong>{formatDuration(data.metrics.savedMs)}</strong></div>
      </div>
      {data.review.length ? <table className="rp-table rp-review">
        <thead><tr><th>Item</th><th>Decision</th><th>Value used</th><th>Reviewer note</th><th className="num">Time</th></tr></thead>
        <tbody>{data.review.map((r, i) => <tr key={i}>
          <td>{r.title}{r.carriedOver && <small className="carried">Carried over from an earlier review</small>}</td>
          <td><b className={`rp-status ${r.status}`}>{r.status}</b></td>
          <td>{r.status === "rejected" ? "Excluded" : r.choice || "—"}</td>
          <td className="muted">{r.note || "—"}</td>
          <td className="num muted">{r.seconds === undefined ? "—" : formatDuration(r.seconds * 1000)}</td>
        </tr>)}</tbody>
      </table> : <p className="rp-lede">No review items were triggered.</p>}
    </section>

    <footer className="rp-foot">Axon Research OS · source-linked, human-reviewed proof of concept. Validate material conclusions against the original filings before external use.</footer>
  </div>;
}

const signed = (v: number) => `${v > 0 ? "+" : v < 0 ? "−" : ""}${Math.abs(v).toFixed(1)}%`;
const barTitle = (b: Bar) => b.value === null ? `${b.company}: ${b.note}` : `${b.company}: ${signed(b.value)}`;

function Cell({ cell, unit, currency }: { cell: KpiCell; unit: "money" | "%" | "units"; currency?: string }) {
  if (cell.status === "missing") return <span className="muted">Not reported</span>;
  if (cell.status === "excluded") return <span className="rp-excluded" title={cell.note}>Excluded on review</span>;
  return <span title={[cell.note, cell.source && `${cell.source.label}, p.${cell.source.page}: “${cell.source.quote}”`].filter(Boolean).join("\n")}>
    {formatKpi(cell.value, unit, currency)}{cell.status === "validated" && <i className="rp-check">✓</i>}
    {cell.tableValue !== undefined && <small className="rp-diff">KPI table: {formatKpi(cell.tableValue, unit, currency)}</small>}
    {cell.source && <small className="rp-page">p.{cell.source.page}</small>}
  </span>;
}

function Chip({ source }: { source: SourceRef }) {
  return <span className="rp-chip" title={source.quote}>{source.label} · p.{source.exactPage ? "" : "~"}{source.page}</span>;
}

type ChartRow = { company: string; bars: Array<{ value: number | null; color: string; label?: string; title: string }>; empty?: string };

/** Horizontal bars from one shared zero baseline; labels at the bar tip, values in the tooltip and the table. */
function BarChart({ rows }: { rows: ChartRow[] }) {
  const values = rows.flatMap(r => r.bars.map(b => b.value)).filter((v): v is number => v !== null);
  const min = Math.min(0, ...values), max = Math.max(0, ...values), range = max - min || 1;
  const zero = (-min / range) * 100;
  return <div className="rp-chart" style={{ ["--zero" as string]: `${zero}%` }}>
    {rows.map(row => <div className="rp-chart-row" key={row.company}>
      <span className="rp-chart-label">{row.company}</span>
      <div className="rp-chart-track">
        {row.empty ? <span className="rp-chart-empty">{row.empty}</span> : row.bars.map((bar, i) => {
          if (bar.value === null) return <div className="rp-bar-line" key={i} title={bar.title}><span className="rp-chart-empty">n/a</span></div>;
          const width = (Math.abs(bar.value) / range) * 100, negative = bar.value < 0;
          return <div className="rp-bar-line" key={i} title={bar.title}>
            <i className={`rp-bar${negative ? " negative" : ""}`} style={{ background: bar.color, width: `${width}%`, left: negative ? `${zero - width}%` : `${zero}%` }} />
            {bar.label && <b className="rp-bar-value" style={negative ? { right: `${100 - zero + width}%` } : { left: `calc(${zero + width}% + 6px)` }}>{bar.label}</b>}
          </div>;
        })}
      </div>
    </div>)}
  </div>;
}
