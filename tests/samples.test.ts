import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

// Isolated database and no LLM, set before lib/db is imported.
process.env.AXON_DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), "axon-samples-"));
delete process.env.OPENAI_API_KEY;
delete process.env.GEMINI_API_KEY;
delete process.env.LLM_PROVIDER;

type Figure = { company: string; year: number; metric: string; value: number; unit: "million" | "%" | "units" };
type Conflict = { company: string; year: number; metric: string; unit: string; correct: number; planted: number };
type GroundTruth = { documents: Array<{ file: string; company: string; year: number; generated: boolean }>; figures: Figure[]; conflicts: Conflict[] };

const samples = path.resolve(import.meta.dirname, "..", "samples");
const truth = JSON.parse(fs.readFileSync(path.join(samples, "ground-truth.json"), "utf8")) as GroundTruth;
const pdf = (file: string) => fs.readFileSync(path.join(samples, file));
const printed = (f: { value: number; unit: string }) => f.unit === "%" ? `${f.value.toFixed(1)}%` : f.value.toLocaleString("en-US");

test("ground truth covers four companies across FY2024 and FY2025 with three planted conflicts", () => {
  assert.equal(truth.documents.length, 8);
  for (const company of ["BMW", "Audi", "Mercedes-Benz", "JLR"])
    assert.deepEqual(truth.documents.filter(d => d.company === company).map(d => d.year).sort(), [2024, 2025], company);
  assert.equal(truth.conflicts.length, 3);
  assert.ok(truth.conflicts.some(c => Math.abs(c.correct - c.planted) / Math.max(c.correct, c.planted) > 0.1), "one planted gap should exceed 10%");
});

test("every ground-truth figure and planted value is printed in its PDF, and each PDF's year is read from its cover", async () => {
  const { extractPdfText } = await import("../lib/ingest");
  const { detectReportYear, normalizeText } = await import("../lib/text");
  for (const doc of truth.documents) {
    const { text } = await extractPdfText(pdf(doc.file));
    const flat = normalizeText(text);
    assert.deepEqual(detectReportYear(text, path.basename(doc.file)), { year: doc.year, source: "text" }, doc.file);
    const missing = truth.figures.filter(f => f.company === doc.company && f.year === doc.year && !flat.includes(printed(f)));
    assert.deepEqual(missing.map(f => `${f.metric} ${printed(f)}`), [], `${doc.file}: figures not found in the PDF text`);
    for (const c of truth.conflicts.filter(c => c.company === doc.company && c.year === doc.year))
      assert.ok(flat.includes(printed({ value: c.planted, unit: c.unit })), `${doc.file}: planted value ${c.planted} missing`);
  }
});

test("upload rejects a year that contradicts the report and fills a blank year from it", async () => {
  const { createProject, getProject } = await import("../lib/db");
  const { ingestPdf, IngestError } = await import("../lib/ingest");
  const project = createProject({ name: "Year check", objective: "Check reporting-year validation on upload.", geography: "Europe" });
  await assert.rejects(ingestPdf({ projectId: project.id, buffer: pdf("reports/Audi_FY2025.pdf"), filename: "Audi_FY2025.pdf", company: "Audi", year: 2024 }),
    (error: unknown) => error instanceof IngestError && /FY2025, but 2024 was entered/.test(error.message));
  const blank = await ingestPdf({ projectId: project.id, buffer: pdf("reports/Audi_FY2025.pdf"), filename: "Audi_FY2025.pdf", company: "Audi" });
  assert.equal(blank.year, 2025);
  const matching = await ingestPdf({ projectId: project.id, buffer: pdf("reports/Audi_FY2024.pdf"), filename: "Audi_FY2024.pdf", company: "  audi ", year: 2024 });
  assert.equal(matching.company, "Audi", "company spelling should be reused from the project");
  assert.equal(getProject(project.id)!.documents.length, 2, "the rejected upload must not be stored");
});

test("the pipeline flags exactly the planted conflicts, and resolving them completes the report", async () => {
  const { createProject, getProject } = await import("../lib/db");
  const { ingestPdf } = await import("../lib/ingest");
  const { runPipeline, resolveWorkItem } = await import("../lib/pipeline");
  const project = createProject({ name: "Sample benchmark", objective: "Benchmark the sample automotive annual reports end to end.", geography: "Europe" });
  for (const doc of truth.documents) await ingestPdf({ projectId: project.id, buffer: pdf(doc.file), filename: path.basename(doc.file), company: doc.company });
  assert.deepEqual(getProject(project.id)!.documents.map(d => `${d.company} ${d.year}`).sort(), truth.documents.map(d => `${d.company} ${d.year}`).sort());

  await runPipeline(project.id);
  let result = getProject(project.id)!;
  assert.equal(result.status, "review");

  // Every figure the report reads from a KPI table is also a claim, so it takes part in the conflict check.
  const { queryAll } = await import("../lib/db");
  const { extractKpis } = await import("../lib/kpis");
  const { extractPdfText } = await import("../lib/ingest");
  const claims = queryAll<{ company: string; year: number; kpi: string | null; currency: string | null }>("SELECT company,year,kpi,currency FROM claims WHERE project_id=?", project.id);
  for (const doc of truth.documents) {
    const keys = extractKpis((await extractPdfText(pdf(doc.file))).text).map(k => k.key).filter(key => key !== "bev_share");
    for (const key of keys) assert.ok(claims.some(c => c.company === doc.company && c.year === doc.year && c.kpi === key), `${doc.file}: no claim for ${key}`);
  }
  assert.ok(claims.filter(c => c.company === "JLR").length >= 8, "JLR figures should be checked too");
  assert.ok(claims.some(c => c.currency === "£"));
  const conflicts = result.workItems.filter(w => w.type === "metric_conflict");
  type Option = { id: string; company: string; year: number; metric: string; value: number };
  const matches = (c: Conflict, options: Option[]) => options.every(o => o.company === c.company && o.year === c.year) && options.map(o => o.value).sort().join() === [c.correct, c.planted].sort().join();
  for (const planted of truth.conflicts) {
    const item = conflicts.find(w => matches(planted, w.payload.options as Option[]));
    assert.ok(item, `planted conflict not flagged: ${planted.company} ${planted.year} ${planted.metric}`);
    const gap = Math.abs(planted.correct - planted.planted) / Math.max(planted.correct, planted.planted);
    assert.equal(item.priority, gap > 0.1 ? "high" : "medium", `${planted.company} priority`);
  }
  assert.equal(conflicts.length, truth.conflicts.length, `unplanned conflicts: ${conflicts.map(w => w.title).join("; ")}`);
  assert.deepEqual(conflicts.map(w => w.payload.kpi).sort(), ["bev_deliveries", "ebit", "revenue"], "each conflict names the KPI it decides");

  for (const item of result.workItems.filter(w => w.status === "open")) {
    const options = (item.payload.options || []) as Option[];
    const planted = truth.conflicts.find(c => matches(c, options));
    await resolveWorkItem(project.id, item.id, { action: "approve", selectedClaimId: planted ? options.find(o => o.value === planted.correct)!.id : undefined, note: "Matches ground truth" });
  }
  result = getProject(project.id)!;
  assert.equal(result.status, "complete");
  const report = result.report?.content || "";
  assert.match(report, /## Validated figures/);
  for (const c of truth.conflicts) assert.ok(report.includes(`**${c.correct} ${c.unit}**`), `report should use the correct ${c.company} value`);
});
