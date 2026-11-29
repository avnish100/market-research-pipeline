import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

test("runs documents through evidence, analysis and deliverable stages", async () => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), "axon-test-"));
  process.env.AXON_DATA_DIR = directory;
  delete process.env.OPENAI_API_KEY;
  delete process.env.GEMINI_API_KEY;
  delete process.env.LLM_PROVIDER;
  const { createProject, addDocument, getProject } = await import("../lib/db");
  const { runPipeline, resolveWorkItem } = await import("../lib/pipeline");
  const project = createProject({ name: "Automotive test", objective: "Compare automotive competitors using annual report evidence.", geography: "Europe" });
  const common = [
    "Revenue reached EUR 153.2 billion and adjusted margin was 12.6%.",
    "Electric vehicle demand grew while battery investment supported electrification.",
    "Market share and vehicle deliveries strengthened the competitive position.",
    "The passenger cars segment improved profit and free cash flow.",
    "Customer orders showed resilient consumer demand despite affordability pressure.",
    "Supply chain risk and regulation created uncertainty and potential impairment.",
    "Software investment and new model launches created an opportunity for growth.",
  ].join(" ").repeat(8);
  addDocument({ projectId: project.id, company: "Alpha Motors", year: 2024, filename: "alpha.pdf", path: "alpha.pdf", pages: 120, text: common });
  addDocument({ projectId: project.id, company: "Beta Auto", year: 2024, filename: "beta.pdf", path: "beta.pdf", pages: 100, text: common.replace("153.2", "140.1") });
  await runPipeline(project.id);
  let result = getProject(project.id)!;
  assert.ok(result.stats.cleanEvidence > 0);
  assert.ok(result.stats.numericClaims > 0);
  assert.ok(result.insights.length >= 4);
  for (const item of result.workItems.filter(x => x.status === "open")) {
    const options = (item.payload.options || []) as Array<{ id: string }>;
    await resolveWorkItem(project.id, item.id, { action: "approve", selectedClaimId: options[0]?.id, note: "Accepted for test" });
  }
  result = getProject(project.id)!;
  assert.equal(result.status, "complete");
  assert.equal(result.progress, 100);
  assert.match(result.report?.content || "", /Source register/);
  assert.match(result.report?.content || "", /Alpha Motors/);
});

test("reviewer-selected value for a metric conflict flows into the report", async () => {
  const { createProject, addDocument, getProject } = await import("../lib/db");
  const { runPipeline, resolveWorkItem } = await import("../lib/pipeline");
  const project = createProject({ name: "Conflict test", objective: "Check that reviewer decisions on conflicting figures reach the report.", geography: "Europe" });
  const filler = "Electric vehicle demand grew while battery investment supported electrification across the passenger cars segment. ".repeat(10);
  addDocument({ projectId: project.id, company: "Gamma Cars", year: 2024, filename: "gamma.pdf", path: "gamma.pdf", pages: 80,
    text: `Group revenue reached EUR 120.5 billion in the year under review. ${filler} In the segment overview, group revenue reached EUR 98.7 billion according to restated figures. ${filler}` });
  addDocument({ projectId: project.id, company: "Delta Auto", year: 2024, filename: "delta.pdf", path: "delta.pdf", pages: 90, text: `Market share and vehicle deliveries strengthened the competitive position of the company. ${filler}` });
  await runPipeline(project.id);

  const conflict = getProject(project.id)!.workItems.find(x => x.type === "metric_conflict" && x.status === "open");
  assert.ok(conflict, "expected a metric conflict work item");
  const options = conflict.payload.options as Array<{ id: string; value: number }>;
  await assert.rejects(resolveWorkItem(project.id, conflict.id, { action: "approve", selectedClaimId: "not-an-option" }), /Select one of the conflicting values/);
  const chosen = options.find(x => x.value === 98.7)!, other = options.find(x => x.value !== 98.7)!;
  await resolveWorkItem(project.id, conflict.id, { action: "approve", selectedClaimId: chosen.id, note: "Restated figure" });
  for (const item of getProject(project.id)!.workItems.filter(x => x.status === "open")) await resolveWorkItem(project.id, item.id, { action: "approve" });

  const result = getProject(project.id)!;
  assert.equal(result.status, "complete");
  const report = result.report?.content || "";
  assert.match(report, /## Validated figures/);
  assert.match(report, /\| Gamma Cars \| 2024 \| .* \| \*\*98\.7 billion\*\* \|/);
  assert.ok(report.includes(`${other.value} billion (E-`), "superseded value should be listed with its source");
  assert.match(report, /selected 98\.7 billion · Restated figure/);
  assert.equal((result.workItems.find(x => x.id === conflict.id)!.decision as { selectedClaimId?: string }).selectedClaimId, chosen.id);
});

test("approve all resolves the queue and finalizes the report", async () => {
  const { createProject, addDocument, getProject } = await import("../lib/db");
  const { runPipeline, approveAllWorkItems } = await import("../lib/pipeline");
  const project = createProject({ name: "Batch review test", objective: "Verify batch approval of human review checkpoints.", geography: "Europe" });
  const text = [
    "Revenue reached EUR 80.2 billion and adjusted margin was 9.4%.",
    "Electric vehicle demand grew while battery investment supported electrification.",
    "Market share and vehicle deliveries strengthened the competitive position.",
    "The passenger cars segment improved profit and free cash flow.",
    "Customer orders remained stable despite affordability pressure.",
    "Supply chain regulation created uncertainty while software launches created growth opportunities.",
  ].join(" ").repeat(8);
  addDocument({ projectId: project.id, company: "Solo Motors", year: 2024, filename: "solo.pdf", path: "solo.pdf", pages: 60, text });
  await runPipeline(project.id);
  const before = getProject(project.id)!;
  assert.ok(before.stats.openReviews > 0);
  const { approved, remaining } = await approveAllWorkItems(project.id);
  const after = getProject(project.id)!;
  assert.equal(approved, before.stats.openReviews);
  assert.equal(remaining, 0);
  assert.equal(after.stats.openReviews, 0);
  assert.equal(after.status, "complete");
  assert.ok(after.workItems.every(item => item.status === "approved"));
  assert.ok(after.workItems.every(item => (item.decision as { batch?: boolean } | null)?.batch === true));
});

test("approve all leaves conflicting figures for an explicit choice", async () => {
  const { createProject, addDocument, getProject } = await import("../lib/db");
  const { runPipeline, approveAllWorkItems } = await import("../lib/pipeline");
  const project = createProject({ name: "Batch with conflict", objective: "Check that batch approval never picks a conflicting value.", geography: "Europe" });
  const filler = "Electric vehicle demand grew while battery investment supported electrification across the passenger cars segment. ".repeat(10);
  addDocument({ projectId: project.id, company: "Gamma Cars", year: 2024, filename: "gamma.pdf", path: "gamma.pdf", pages: 80,
    text: `Group revenue reached EUR 120.5 billion in the year under review. ${filler} In the segment overview, group revenue reached EUR 98.7 billion according to restated figures. ${filler}` });
  await runPipeline(project.id); // One company, so a coverage item is raised alongside the conflict.
  assert.ok(getProject(project.id)!.workItems.some(w => w.type !== "metric_conflict" && w.status === "open"), "needs a non-conflict item to batch-approve");

  const { remaining } = await approveAllWorkItems(project.id);
  const after = getProject(project.id)!;
  assert.equal(remaining, 1);
  assert.equal(after.status, "review");
  assert.equal(after.report, null);
  assert.equal(after.workItems.find(w => w.type === "metric_conflict")!.status, "open");
  for (const item of after.workItems.filter(w => w.status === "approved")) {
    const decision = item.decision as { batch?: boolean; durationSeconds?: number; selectedClaimId?: string };
    assert.equal(decision.batch, true);
    assert.equal(decision.durationSeconds, undefined);
    assert.equal(decision.selectedClaimId, undefined);
  }
  assert.equal(after.metrics.reviewMs, null, "untimed batch decisions must not count as zero review time");
});

test("a KPI in a passage marked as noise is not a claim, but the report still shows it", async () => {
  const { createProject, addDocument, queryAll } = await import("../lib/db");
  const { runPipeline } = await import("../lib/pipeline");
  const { buildReportData } = await import("../lib/report-data");
  const project = createProject({ name: "Noisy KPI", objective: "Check KPI figures that sit in boilerplate passages.", geography: "Europe" });
  const filler = "Electric vehicle demand grew while battery investment supported electrification across the passenger cars segment. ".repeat(10);
  addDocument({ projectId: project.id, company: "Noisy Motors", year: 2024, filename: "noisy.pdf", path: "noisy.pdf", pages: 4,
    text: `${filler} Group Revenues (€ million) 152,180 and the outlook that follows contains forward-looking statements about demand. ${filler}` });
  await runPipeline(project.id);
  assert.deepEqual(queryAll("SELECT id FROM claims WHERE project_id=? AND kpi='revenue'", project.id), []);
  const cell = buildReportData(project.id)!.tables[0].rows.find(r => r.kpi.key === "revenue")!.cells[2024];
  assert.deepEqual([cell.status, cell.value], ["extracted", 152180]);
});

test("resolving an item on a project that never ran does not create a report", async () => {
  const { createProject, execute, getProject } = await import("../lib/db");
  const { resolveWorkItem } = await import("../lib/pipeline");
  const project = createProject({ name: "Never ran", objective: "A monitor raised a review item before any pipeline run.", geography: "Europe" });
  const itemId = crypto.randomUUID();
  execute("INSERT INTO work_items (id,project_id,type,title,description,priority,status,payload,created_at) VALUES (?,?,?,?,?,?,?,?,?)",
    itemId, project.id, "source_update", "Source changed", "A new version was detected.", "medium", "open", "{}", new Date().toISOString());
  await resolveWorkItem(project.id, itemId, { action: "approve" });
  const after = getProject(project.id)!;
  assert.equal(after.status, "draft");
  assert.equal(after.report, null);
});
