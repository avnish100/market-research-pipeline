/**
 * Structured data for the visual report page (app/projects/[id]/report). Everything comes from the project's own
 * documents, evidence, insights and review decisions; the sample ground truth is never read here.
 */
import { getProject, queryAll } from "./db";
import { KPIS, extractKpis, formatChange, formatKpi, pageAt, type ExtractedKpi, type KpiDef, type KpiKey } from "./kpis";
import { supersededNotes } from "./review-text";
import { normalizeText } from "./text";
import { OTHER_THEME, THEMES, gapLines, themeFor, type ThemeGap } from "./themes";
import type { ProjectDetail, RunMetrics } from "./types";

export type SourceRef = { label: string; page: number; exactPage: boolean; quote: string };
export type KpiCell = { value: number | null; status: "extracted" | "validated" | "excluded" | "missing"; definition?: string; source?: SourceRef; note?: string; tableValue?: number };
export type KpiRow = { kpi: KpiDef; cells: Record<number, KpiCell>; change: string | null };
export type CompanyTable = { company: string; currency?: "€" | "£"; rows: KpiRow[] };
export type KpiCard = { company: string; year: number; currency?: string; figures: Array<{ kpi: KpiDef; value: number | null; change: string | null; validated: boolean }> };
export type Bar = { company: string; value: number | null; note?: string };
export type ReportData = {
  project: Pick<ProjectDetail, "id" | "name" | "objective" | "geography" | "status" | "analyst">;
  generatedAt: string; humanValidated: boolean; stale: boolean; openReviews: number;
  years: number[]; companies: string[];
  tables: CompanyTable[]; cards: KpiCard[];
  charts: { growth: Bar[]; bevShare: Array<{ company: string; values: Record<number, number | null> }>; from: number; to: number } | null;
  themes: Array<{ theme: string; insights: Array<{ title: string; body: string; confidence: number; sources: SourceRef[]; corrections: string[] }> }>;
  caveats: string[];
  review: Array<{ title: string; status: string; choice?: string; note?: string; seconds?: number; carriedOver: boolean }>;
  metrics: RunMetrics;
};

type Doc = { id: string; company: string; year: number; filename: string; raw_text: string };
type Option = { id: string; evidence_id: string; company: string; year: number; metric: string; value: number; unit: string; base_value?: number | null };
type Decision = { selectedClaimId?: string; note?: string; durationSeconds?: number; carriedOver?: boolean };

/** Lower-cases a leading word for use mid-sentence, but leaves acronyms such as BEV or EBIT alone. */
const lowerFirst = (s: string) => /^[A-Z]{2}/.test(s) ? s : s.charAt(0).toLowerCase() + s.slice(1);
const sourceLabel = (doc: Pick<Doc, "company" | "year">) => `${doc.company} AR ${doc.year}`;

export function buildReportData(projectId: string): ReportData | null {
  const project = getProject(projectId);
  if (!project) return null;
  const docs = queryAll<Doc>("SELECT id,company,year,filename,raw_text FROM documents WHERE project_id=? ORDER BY company,year", projectId);
  const years = [...new Set(docs.map(d => d.year))].sort((a, b) => a - b);
  const companies = [...new Set(docs.map(d => d.company))].sort((a, b) => a.localeCompare(b));

  // KPIs per company and year; if a company filed two reports for one year, the first one read is used.
  const extracted = new Map<string, { doc: Doc; kpi: ExtractedKpi }>();
  for (const doc of docs) for (const kpi of extractKpis(doc.raw_text)) {
    const id = `${doc.company}|${doc.year}|${kpi.key}`;
    if (!extracted.has(id)) extracted.set(id, { doc, kpi });
  }

  // Reviewer decisions on conflicting figures override or exclude the extracted value.
  const evidencePage = evidenceLocator(projectId, docs);
  // Only conflicts that name a KPI decide a report figure; the pipeline sets that key, so no label guessing is needed.
  const decisions = new Map<string, { status: string; chosen?: Option; options: number; note?: string }>();
  for (const item of project.workItems.filter(w => w.type === "metric_conflict" && w.status !== "open")) {
    const options = (item.payload.options || []) as Option[], decision = item.decision as Decision | null;
    const key = item.payload.kpi as KpiKey | undefined;
    if (!key || !options[0]) continue;
    decisions.set(`${options[0].company}|${options[0].year}|${key}`, { status: item.status, chosen: options.find(o => o.id === decision?.selectedClaimId), options: options.length, note: decision?.note });
  }

  const cell = (company: string, year: number, key: KpiKey): KpiCell => {
    const found = extracted.get(`${company}|${year}|${key}`), decision = decisions.get(`${company}|${year}|${key}`);
    const source = found && { label: sourceLabel(found.doc), page: found.kpi.page, exactPage: true, quote: found.kpi.quote };
    if (decision?.status === "rejected") return { value: null, status: "excluded", definition: found?.kpi.definition, note: "Conflicting figures were excluded on review" };
    if (decision?.status === "approved" && decision.chosen) {
      const chosenSource = evidencePage(decision.chosen.evidence_id);
      const chosen = decision.chosen.base_value ?? decision.chosen.value; // In the KPI's unit: money in millions.
      const differs = found && found.kpi.value !== chosen;
      return { value: chosen, status: "validated", definition: found?.kpi.definition, source: chosenSource || source, ...(differs ? { tableValue: found!.kpi.value } : {}),
        note: [`Reviewer selected ${chosen.toLocaleString("en-US")} from ${decision.options} conflicting statements`, differs ? `the report table shows ${found!.kpi.value.toLocaleString("en-US")}` : "", decision.note].filter(Boolean).join("; ") };
    }
    // A derived BEV share follows its inputs: excluded or reviewer-set BEV deliveries change it.
    if (key === "bev_share") {
      const bev = cell(company, year, "bev_deliveries"), all = cell(company, year, "deliveries");
      if (bev.status === "excluded" || all.status === "excluded") return { value: null, status: "excluded", definition: found?.kpi.definition, note: "An input was excluded on review" };
      if (bev.value !== null && all.value !== null) return { value: Math.round((bev.value / all.value) * 1000) / 10, status: bev.status === "validated" || all.status === "validated" ? "validated" : "extracted", definition: found?.kpi.definition, source };
    }
    return found ? { value: found.kpi.value, status: "extracted", definition: found.kpi.definition, source } : { value: null, status: "missing" };
  };

  const tables: CompanyTable[] = companies.map(company => {
    const rows = KPIS.map(kpi => {
      const cells = Object.fromEntries(years.map(year => [year, cell(company, year, kpi.key)])) as Record<number, KpiCell>;
      const [from, to] = years.slice(-2);
      return { kpi, cells, change: years.length > 1 ? formatChange(cells[from].value, cells[to].value, kpi.unit) : null };
    });
    const currency = [...extracted.values()].find(x => x.doc.company === company && x.kpi.currency)?.kpi.currency;
    return { company, currency, rows };
  });

  const latest = years[years.length - 1];
  const cards: KpiCard[] = tables.map(t => ({ company: t.company, year: latest, currency: t.currency,
    figures: (["revenue", "operating_margin", "bev_share"] as KpiKey[]).map(key => {
      const row = t.rows.find(r => r.kpi.key === key)!;
      return { kpi: row.kpi, value: row.cells[latest]?.value ?? null, change: row.change, validated: row.cells[latest]?.status === "validated" };
    }) }));

  let charts: ReportData["charts"] = null;
  if (years.length > 1) {
    const [from, to] = years.slice(-2);
    const row = (t: CompanyTable, key: KpiKey) => t.rows.find(r => r.kpi.key === key)!;
    charts = { from, to,
      growth: tables.map(t => {
        const r = row(t, "revenue"), a = r.cells[from].value, b = r.cells[to].value;
        return { company: t.company, value: a && b ? Math.round((b / a - 1) * 1000) / 10 : null, note: a && b ? undefined : "Not available for both years" };
      }),
      bevShare: tables.map(t => ({ company: t.company, values: { [from]: row(t, "bev_share").cells[from].value, [to]: row(t, "bev_share").cells[to].value } })),
    };
  }

  // Insights grouped by theme, in the pipeline's theme order, with readable source chips.
  const grouped = new Map<string, ReportData["themes"][number]["insights"]>();
  const superseded = supersededNotes(project.workItems);
  for (const insight of project.insights) {
    const theme = themeFor(insight.category, insight.title);
    const corrections = insight.evidence_ids.map(id => superseded.get(id)).filter((x): x is string => Boolean(x));
    grouped.set(theme, [...(grouped.get(theme) || []), { title: insight.title, body: insight.body, confidence: insight.confidence, sources: insight.evidence_ids.map(evidencePage).filter((x): x is SourceRef => Boolean(x)), corrections }]);
  }
  const themes = [...THEMES.map(t => t.name), OTHER_THEME].filter(t => grouped.has(t)).map(theme => ({ theme, insights: grouped.get(theme)! }));

  const review = project.workItems.map(item => {
    const decision = item.decision as Decision | null;
    const chosen = ((item.payload.options || []) as Option[]).find(o => o.id === decision?.selectedClaimId);
    return { title: item.title, status: item.status, choice: chosen && `${chosen.value.toLocaleString("en-US")} ${chosen.unit}`, note: decision?.note, seconds: decision?.durationSeconds, carriedOver: Boolean(decision?.carriedOver) };
  });

  return {
    project: { id: project.id, name: project.name, objective: project.objective, geography: project.geography, status: project.status, analyst: project.analyst },
    generatedAt: project.report?.created_at || project.updated_at,
    humanValidated: project.status === "complete" && project.stats.openReviews === 0 && !project.stale,
    stale: project.stale,
    openReviews: project.stats.openReviews,
    years, companies, tables, cards, charts, themes, review,
    caveats: caveats(docs, tables, themes, project.metrics.gaps),
    metrics: project.metrics,
  };
}

/** Finds an evidence passage in its document's text to give it a real page number (falls back to the pipeline's estimate). */
function evidenceLocator(projectId: string, docs: Doc[]) {
  const rows = new Map(queryAll<{ id: string; document_id: string; content: string; page: number }>("SELECT id,document_id,content,page FROM evidence WHERE project_id=?", projectId).map(r => [r.id, r]));
  const flat = new Map(docs.map(d => [d.id, normalizeText(d.raw_text)]));
  const byId = new Map(docs.map(d => [d.id, d]));
  return (evidenceId: string): SourceRef | null => {
    const row = rows.get(evidenceId), doc = row && byId.get(row.document_id);
    if (!row || !doc) return null;
    const at = flat.get(doc.id)!.indexOf(row.content.slice(0, 80));
    return { label: sourceLabel(doc), page: at >= 0 ? pageAt(flat.get(doc.id)!, at) : row.page, exactPage: at >= 0, quote: row.content.slice(0, 280) };
  };
}

function caveats(docs: Doc[], tables: CompanyTable[], themes: ReportData["themes"], gaps: ThemeGap[]): string[] {
  const notes: string[] = [];
  for (const kpi of KPIS) {
    const definitions = new Map<string, string[]>();
    for (const t of tables) {
      const definition = Object.values(t.rows.find(r => r.kpi.key === kpi.key)!.cells).find(c => c.definition)?.definition;
      if (definition) definitions.set(definition, [...(definitions.get(definition) || []), t.company]);
    }
    if (definitions.size > 1 && !kpi.derived)
      notes.push(`${kpi.label} is defined differently: ${[...definitions].map(([d, cs]) => `${cs.join(", ")} — ${lowerFirst(d)}`).join("; ")}.`);
  }
  const share = KPIS.find(k => k.key === "bev_share")!;
  if (tables.some(t => Object.values(t.rows.find(r => r.kpi.key === "bev_share")!.cells).some(c => c.value !== null)))
    notes.push(`${share.label} is derived as BEV deliveries ÷ deliveries, so it inherits both definitions above and is not a figure the companies report.`);

  const currencies = new Map<string, string[]>();
  for (const t of tables) if (t.currency) currencies.set(t.currency, [...(currencies.get(t.currency) || []), t.company]);
  if (currencies.size > 1)
    notes.push(`Amounts are in each company's reporting currency (${[...currencies].map(([c, cs]) => `${c}: ${cs.join(", ")}`).join("; ")}) and are not converted, so revenue is compared on growth rather than size.`);

  const fiscal = new Map<string, string>();
  for (const doc of docs) {
    const m = doc.raw_text.match(/\(ended\s+(January|February|March|April|May|June|July|August|September|October|November)\s+\d{1,2},?\s+\d{4}\)/);
    if (m) fiscal.set(doc.company, m[1]);
  }
  for (const [company, month] of fiscal) notes.push(`${company}'s fiscal year ends in ${month}, so its years do not align with the calendar years of the other companies.`);

  const missing = KPIS.filter(k => !k.derived).flatMap(k => tables.filter(t => Object.values(t.rows.find(r => r.kpi.key === k.key)!.cells).every(c => c.status === "missing")).map(t => `${lowerFirst(k.label)} for ${t.company}`));
  if (missing.length) notes.push(`Not reported in the source documents: ${missing.join("; ")}.`);

  const excluded = tables.flatMap(t => t.rows.flatMap(r => Object.entries(r.cells).filter(([, c]) => c.status === "excluded" && !r.kpi.derived).map(([y]) => `${t.company} ${lowerFirst(r.kpi.label)} ${y}`)));
  const overridden = tables.flatMap(t => t.rows.flatMap(r => Object.entries(r.cells).filter(([, c]) => c.tableValue !== undefined).map(([y, c]) => `${t.company} ${lowerFirst(r.kpi.label)} ${y} (chosen ${formatKpi(c.value, r.kpi.unit, t.currency)}; the report's own KPI table shows ${formatKpi(c.tableValue!, r.kpi.unit, t.currency)})`)));
  if (overridden.length) notes.push(`A reviewer chose a value that differs from the company's own KPI table: ${overridden.join("; ")}. Check these decisions before sharing.`);
  if (excluded.length) notes.push(`Excluded on review after conflicting figures: ${excluded.join("; ")}.`);

  if (themes.some(t => t.insights.some(i => i.sources.some(s => !s.exactPage)))) notes.push("Source pages marked “~” are estimated from the passage's position in the document.");
  notes.push(...gapLines(gaps));
  if (docs.length && docs.every(d => d.raw_text.includes("SYNTHETIC HACKATHON DATASET"))) notes.push("All sources are synthetic sample reports. Results have not been validated on real filings.");
  return notes;
}
