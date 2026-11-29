import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

// Isolated database and no LLM, set before lib/db is imported.
process.env.AXON_DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), "axon-carry-"));
delete process.env.OPENAI_API_KEY;
delete process.env.GEMINI_API_KEY;
delete process.env.LLM_PROVIDER;

const filler = "Electric vehicle demand grew while battery investment supported electrification across the passenger cars segment. Supply chain risk created uncertainty and growth opportunity. Customer orders and market share improved profit. ".repeat(6);
const report = (second: string) => `Group revenues reached EUR 120.5 billion. ${filler} In the income statement, group revenues were EUR ${second} billion. ${filler}`;

test("a rerun keeps decisions on unchanged conflicts and reopens changed ones", async () => {
  const { createProject, addDocument, getProject } = await import("../lib/db");
  const { runPipeline, resolveWorkItem } = await import("../lib/pipeline");
  const project = createProject({ name: "Carry over", objective: "Check that review decisions survive a rerun.", geography: "Europe" });
  addDocument({ projectId: project.id, company: "Gamma", year: 2024, filename: "g.pdf", path: "g.pdf", pages: 10, text: report("98.7") });
  addDocument({ projectId: project.id, company: "Delta", year: 2024, filename: "d.pdf", path: "d.pdf", pages: 10, text: `Market share strengthened the competitive position. ${filler}` });
  const conflicts = () => getProject(project.id)!.workItems.filter(x => x.type === "metric_conflict");

  await runPipeline(project.id);
  const first = conflicts()[0];
  const chosen = (first.payload.options as Array<{ id: string; value: number }>).find(x => x.value === 98.7)!;
  await resolveWorkItem(project.id, first.id, { action: "approve", selectedClaimId: chosen.id, note: "Restated" });
  assert.equal(getProject(project.id)!.status, "complete");

  // Twice, to show that a carried decision carries again.
  for (let run = 0; run < 2; run++) {
    await runPipeline(project.id);
    const result = getProject(project.id)!;
    assert.equal(result.status, "complete");
    assert.equal(conflicts().length, 1);
    const item = conflicts()[0], decision = item.decision as { selectedClaimId: string; carriedOver: boolean; note: string };
    assert.equal(item.status, "approved");
    assert.equal(decision.carriedOver, true);
    assert.equal(decision.note, "Restated");
    assert.equal((item.payload.options as Array<{ id: string; value: number }>).find(x => x.id === decision.selectedClaimId)?.value, 98.7);
    assert.match(result.report!.content, /\*\*98\.7 billion\*\*/);
    assert.match(result.report!.content, /Restated · carried over from an earlier review/);
  }

  // A third, new value for the same metric must go back to the reviewer.
  addDocument({ projectId: project.id, company: "Gamma", year: 2024, filename: "g2.pdf", path: "g2.pdf", pages: 10, text: `Group revenues reached EUR 75.2 billion. ${filler}` });
  await runPipeline(project.id);
  assert.equal(getProject(project.id)!.status, "review");
  assert.deepEqual(conflicts().map(x => [x.status, x.decision]), [["open", null]]);
  assert.deepEqual((conflicts()[0].payload.options as Array<{ value: number }>).map(x => x.value).sort((a, b) => a - b), [75.2, 98.7, 120.5], "every stated value is offered");
});

test("a decision stored before KPI keys existed reopens instead of breaking the run", async () => {
  const { createProject, addDocument, execute, getProject } = await import("../lib/db");
  const { runPipeline } = await import("../lib/pipeline");
  const project = createProject({ name: "Old decision", objective: "Check an old-format conflict decision.", geography: "Europe" });
  addDocument({ projectId: project.id, company: "Gamma", year: 2024, filename: "g.pdf", path: "g.pdf", pages: 10, text: report("98.7") });
  addDocument({ projectId: project.id, company: "Delta", year: 2024, filename: "d.pdf", path: "d.pdf", pages: 10, text: `Market share strengthened the competitive position. ${filler}` });
  // The payload shape written by the previous release: no kpi, no base_value, raw values.
  const old = (id: string, value: number) => ({ id, evidence_id: "e-old", company: "Gamma", metric: "Group revenues", value, unit: "billion", year: 2024 });
  execute("INSERT INTO work_items (id,project_id,type,title,description,priority,status,payload,decision,created_at,resolved_at) VALUES (?,?,?,?,?,?,?,?,?,?,?)",
    crypto.randomUUID(), project.id, "metric_conflict", "Gamma: conflicting Group revenues values", "Old item", "high", "approved",
    JSON.stringify({ options: [old("a", 120.5), old("b", 98.7)], values: [98.7, 120.5] }), JSON.stringify({ action: "approve", selectedClaimId: "b" }), new Date().toISOString(), new Date().toISOString());
  await runPipeline(project.id);
  const items = getProject(project.id)!.workItems.filter(x => x.type === "metric_conflict");
  assert.deepEqual(items.map(x => x.status), ["open"]);
});
