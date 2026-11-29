import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { extractKpis, formatChange, kpiForMetric, type KpiKey } from "../lib/kpis";
import { themeFor } from "../lib/themes";
import type { ClaimKind } from "../lib/text";

// Isolated database and no LLM, set before lib/db is imported.
process.env.AXON_DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), "axon-report-"));
delete process.env.OPENAI_API_KEY;
delete process.env.GEMINI_API_KEY;
delete process.env.LLM_PROVIDER;

type GroundTruth = { documents: Array<{ file: string; company: string; year: number }>; figures: Array<{ company: string; year: number; key?: string; value: number }>; conflicts: Array<{ company: string; year: number; correct: number; planted: number }> };
const samples = path.resolve(import.meta.dirname, "..", "samples");
const truth = JSON.parse(fs.readFileSync(path.join(samples, "ground-truth.json"), "utf8")) as GroundTruth;
const pdf = (file: string) => fs.readFileSync(path.join(samples, file));
// Ground-truth keys → KPI keys (the ground truth is only used here, to test the extractor).
const KEYS: Record<string, KpiKey> = { revenue: "revenue", ebit: "ebit", operating_margin: "operating_margin", net_profit: "net_profit", total_deliveries: "deliveries", bev_deliveries: "bev_deliveries", bev_share: "bev_share" };

test("the KPI dictionary reads every keyed ground-truth figure from the sample reports, with real pages", async () => {
  const { extractPdfText } = await import("../lib/ingest");
  let checked = 0;
  for (const doc of truth.documents) {
    const kpis = extractKpis((await extractPdfText(pdf(doc.file))).text);
    for (const figure of truth.figures.filter(f => f.company === doc.company && f.year === doc.year && f.key && KEYS[f.key])) {
      assert.equal(kpis.find(k => k.key === KEYS[figure.key!])?.value, figure.value, `${doc.file} ${figure.key}`);
      checked++;
    }
    assert.ok(kpis.every(k => k.page >= 1 && k.page <= 2), `${doc.file}: pages`);
  }
  assert.ok(checked >= 45, `checked ${checked} figures`);
  assert.equal(extractKpis("Battery Electric Vehicles (BEV) 100 -- 1 of 2 -- Total Automotive Deliveries 1,000").find(k => k.key === "deliveries")!.page, 2);
});

test("a reviewer's choice supersedes only the passages that stated another value", async () => {
  const { supersededNotes } = await import("../lib/review-text");
  const option = (id: string, evidence_id: string, value: number) => ({ id, evidence_id, company: "BMW", year: 2024, metric: "Group revenues", value, unit: "million" });
  const notes = supersededNotes([{ type: "metric_conflict", status: "approved",
    payload: { kpi: "revenue", options: [option("c1", "aaaaaaaa-1", 152180), option("c2", "bbbbbbbb-2", 134600)] }, decision: { action: "approve", selectedClaimId: "c1" } }]);
  assert.deepEqual([...notes.keys()], ["bbbbbbbb-2"]);
  assert.match(notes.get("bbbbbbbb-2")!, /reviewer-validated value is 152180 million/);
});

test("maps labels to KPIs and themes, and formats changes", () => {
  const labels: Array<[string, ClaimKind, string | null]> = [
    ["Group revenues", "money", "revenue"], ["with consolidated revenues", "money", "revenue"], ["Reported EBIT", "money", "ebit"],
    ["Operating profit", "money", "ebit"], ["Profit after tax", "money", "net_profit"], ["Automotive EBIT margin", "%", "operating_margin"],
    ["Battery-electric passenger car deliveries", "units", "bev_deliveries"],
    // An adjusted figure is a different measure from the plain one.
    ["Adjusted Group EBIT", "money", null], ["with an adjusted return on sales", "%", null],
    // Sub-metrics and look-alikes must not land on a headline KPI.
    ["Revenue growth", "%", null], ["Automotive revenues", "money", null], ["Automotive segment revenues", "money", null], ["EBITDA margin", "%", null],
    ["yielding an EBT margin", "%", null], ["Ducati motorcycle deliveries", "units", null], ["The core BMW brand achieved record deliveries", "units", null],
  ];
  for (const [label, kind, expected] of labels) assert.equal(kpiForMetric(label, kind), expected, label);
  // When the report's own headline figure is the adjusted one, only adjusted statements are the same measure.
  assert.deepEqual([kpiForMetric("Adjusted Group EBIT", "money", true), kpiForMetric("with an adjusted return on sales", "%", true), kpiForMetric("Reported EBIT", "money", true), kpiForMetric("EBIT", "money", true)],
    ["ebit", "operating_margin", null, null]);
  assert.deepEqual(["Financials", "Demand", "electrification", "Segments", "Risks", "Something else"].map(c => themeFor(c)),
    ["Financial performance", "Consumer demand", "Electrification", "Segments", "Risks", "Other themes"]);
  assert.deepEqual([formatChange(100, 104.1, "money"), formatChange(10.1, 9.8, "%"), formatChange(null, 1, "units")], ["+4.1%", "−0.3 pp", null]);
});

test("report data marks reviewer-validated and excluded figures and explains comparability", async () => {
  const { createProject, getProject: getProjectNow } = await import("../lib/db");
  const { ingestPdf } = await import("../lib/ingest");
  const { runPipeline, resolveWorkItem } = await import("../lib/pipeline");
  const { buildReportData } = await import("../lib/report-data");
  const project = createProject({ name: "Visual report", objective: "Build the visual report from the sample reports.", geography: "Europe" });
  for (const doc of truth.documents) await ingestPdf({ projectId: project.id, buffer: pdf(doc.file), filename: path.basename(doc.file), company: doc.company });
  await runPipeline(project.id);

  let data = buildReportData(project.id)!;
  assert.equal(data.humanValidated, false);
  assert.deepEqual(data.years, [2024, 2025]);
  assert.deepEqual(data.companies, ["Audi", "BMW", "JLR", "Mercedes-Benz"]);
  // No sample report discusses risks, and Segments wording appears only for BMW and Mercedes-Benz.
  assert.deepEqual(data.metrics.gaps.find(g => g.theme === "Risks"), { theme: "Risks", missing: ["Audi", "BMW", "JLR", "Mercedes-Benz"], empty: true });
  assert.deepEqual(data.metrics.gaps.find(g => g.theme === "Segments"), { theme: "Segments", missing: ["Audi", "JLR"], empty: false });
  assert.ok(getProjectNow(project.id)!.workItems.some(w => w.type === "coverage" && w.title === "No evidence found for: Risks"));

  // Approve BMW revenue and Audi EBIT with the correct values; reject the Mercedes BEV conflict.
  const { getProject } = await import("../lib/db");
  for (const item of getProject(project.id)!.workItems.filter(w => w.status === "open")) {
    const options = (item.payload.options || []) as Array<{ id: string; company: string; value: number }>;
    const planted = truth.conflicts.find(c => options.some(o => o.company === c.company && o.value === c.correct));
    if (planted?.company === "Mercedes-Benz") await resolveWorkItem(project.id, item.id, { action: "reject", note: "Unclear source" });
    else await resolveWorkItem(project.id, item.id, { action: "approve", selectedClaimId: planted && options.find(o => o.value === planted.correct)!.id, note: "Matches the KPI table" });
  }
  data = buildReportData(project.id)!;
  assert.equal(data.humanValidated, true);
  const cell = (company: string, key: KpiKey, year: number) => data.tables.find(t => t.company === company)!.rows.find(r => r.kpi.key === key)!.cells[year];
  assert.deepEqual([cell("BMW", "revenue", 2024).status, cell("BMW", "revenue", 2024).value], ["validated", 152180]);
  assert.deepEqual([cell("Audi", "ebit", 2024).status, cell("Audi", "ebit", 2024).value], ["validated", 6280]);
  assert.equal(cell("Mercedes-Benz", "bev_deliveries", 2024).status, "excluded");
  assert.equal(cell("Mercedes-Benz", "bev_share", 2024).status, "excluded", "a derived share follows an excluded input");
  assert.deepEqual([cell("BMW", "revenue", 2025).status, cell("BMW", "revenue", 2025).source?.page], ["extracted", 1]);
  assert.equal(cell("JLR", "ebit", 2025).status, "missing");

  const growth = Object.fromEntries(data.charts!.growth.map(b => [b.company, b.value]));
  assert.deepEqual(growth, { Audi: 2.5, BMW: 4.1, JLR: 7.4, "Mercedes-Benz": 2.9 });
  assert.deepEqual(data.charts!.bevShare.find(b => b.company === "BMW")!.values, { 2024: 14.7, 2025: 18.5 });
  assert.equal(data.charts!.bevShare.find(b => b.company === "JLR")!.values[2025], null);
  assert.deepEqual(data.cards.find(c => c.company === "BMW")!.figures.map(f => f.change), ["+4.1%", "−0.3 pp", "+3.8 pp"]);

  const caveats = data.caveats.join("\n");
  assert.match(caveats, /Operating margin is defined differently/);
  assert.match(caveats, /Deliveries is defined differently/);
  assert.match(caveats, /BMW — EBIT \(profit before financial result\)/);
  assert.match(caveats, /€: Audi, BMW, Mercedes-Benz; £: JLR/);
  assert.match(caveats, /JLR's fiscal year ends in March/);
  assert.match(caveats, /operating profit \(EBIT\) for JLR; BEV deliveries for JLR/);
  assert.match(caveats, /Mercedes-Benz BEV deliveries 2024/);
  assert.match(caveats, /synthetic sample reports/);
  assert.match(caveats, /No evidence was found for Risks\./);
  assert.match(caveats, /Segments has no supporting passages for Audi, JLR\./);
  assert.doesNotMatch(caveats, /differs from the company's own KPI table/, "correct choices agree with the KPI table");

  assert.ok(data.themes.length > 0 && data.themes.every(t => t.insights.every(i => i.sources.length > 0 && i.sources.every(s => s.exactPage))));
  assert.deepEqual(data.review.map(r => r.status).sort(), ["approved", "approved", "approved", "rejected"]);

  // A reviewer who picks the planted value is shown next to the company's own KPI table figure.
  const second = createProject({ name: "Wrong pick", objective: "Check that a contradicting reviewer choice stays visible.", geography: "Europe" });
  await ingestPdf({ projectId: second.id, buffer: pdf("reports/BMW_FY2024.pdf"), filename: "BMW_FY2024.pdf", company: "BMW" });
  await ingestPdf({ projectId: second.id, buffer: pdf("reports/BMW_FY2025.pdf"), filename: "BMW_FY2025.pdf", company: "BMW" });
  await runPipeline(second.id);
  for (const item of getProject(second.id)!.workItems.filter(w => w.status === "open")) {
    const wrong = ((item.payload.options || []) as Array<{ id: string; value: number }>).find(o => o.value === 134600);
    await resolveWorkItem(second.id, item.id, { action: "approve", selectedClaimId: wrong?.id });
  }
  const revenue = buildReportData(second.id)!.tables[0].rows.find(r => r.kpi.key === "revenue")!.cells[2024];
  assert.deepEqual([revenue.value, revenue.tableValue], [134600, 152180]);
  assert.match(buildReportData(second.id)!.caveats.join(" "), /BMW revenue 2024 \(chosen €134,600m; the report's own KPI table shows €152,180m\)/);

  // A source added after delivery makes the report stale: it no longer reads as human-validated.
  const { addDocument } = await import("../lib/db");
  const { GET: downloadReport } = await import("../app/api/projects/[id]/report/route");
  const { GET: downloadDraft } = await import("../app/api/reports/draft/route");
  const markdown = async () => (await downloadReport(new Request(`http://localhost/api/projects/${project.id}/report`), { params: Promise.resolve({ id: project.id }) })).text();
  const draft = async () => (await downloadDraft(new Request(`http://localhost/api/reports/draft?project=${project.id}`))).text();
  assert.equal(getProject(project.id)!.stale, false);
  assert.match(await markdown(), /^# Visual report/);
  assert.match(await draft(), /^# Visual report/);
  await new Promise(resolve => setTimeout(resolve, 5)); // ISO timestamps must differ from the report's.
  addDocument({ projectId: project.id, company: "BMW", year: 2025, filename: "late.pdf", path: "late.pdf", pages: 1, text: "Late addendum. ".repeat(20) });
  assert.equal(getProject(project.id)!.stale, true);
  assert.deepEqual([buildReportData(project.id)!.stale, buildReportData(project.id)!.humanValidated], [true, false]);
  // The Markdown downloads say so too: a file leaves the app, so it must carry its own warning.
  const warning = /^> \*\*Out of date:\*\* Sources were added after the last pipeline run, so they are not in this report yet\. Rerun the pipeline to include them\.\n\n# Visual report/;
  assert.match(await markdown(), warning);
  assert.match(await draft(), warning);
});
