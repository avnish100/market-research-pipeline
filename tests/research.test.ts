import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const directory = fs.mkdtempSync(path.join(os.tmpdir(), "axon-research-test-"));
process.env.AXON_DATA_DIR = directory;

test("survey lifecycle collects public and imported demand signals", async () => {
  const { createProject, queryOne } = await import("../lib/db");
  const { createSurvey, publishSurvey, submitSurvey, importSurveyResponses, surveyDemand } = await import("../lib/research");
  const project = createProject({ name: "Demand research", objective: "Prioritize buyer needs", geography: "Europe" });
  const survey = createSurvey(project.id, { title: "Buyer priorities", questions: [
    { type: "multiple", label: "Priorities", required: true, options: ["Price", "Range", "Software"] },
    { type: "text", label: "Why?" },
  ] });
  const token = publishSurvey(project.id, survey.id);
  const question = survey.questions![0];
  submitSurvey(token, { [question.id]: ["Price", "Range"] });
  assert.equal(importSurveyResponses(survey.id, [{ Priorities: "Software;Range", "Why?": "Daily use" }]), 1);
  const demand = surveyDemand(survey.id)[0];
  assert.equal(demand.total, 2);
  assert.deepEqual(demand.options.map(x => [x.option, x.count]), [["Price", 1], ["Range", 2], ["Software", 1]]);
  assert.equal(Number(queryOne<{ n: number }>("SELECT COUNT(*) n FROM audit_events WHERE project_id=?", project.id)?.n), 3);
});

test("regenerating a plan replaces its collection tasks instead of duplicating them", async () => {
  const { createProject, queryOne } = await import("../lib/db");
  const { generatePlan } = await import("../lib/research");
  const project = createProject({ name: "Planner", objective: "Size the opportunity", geography: "Global" });
  generatePlan(project.id);
  const first = Number(queryOne<{ n: number }>("SELECT COUNT(*) n FROM collection_tasks WHERE project_id=?", project.id)?.n);
  generatePlan(project.id);
  const second = Number(queryOne<{ n: number }>("SELECT COUNT(*) n FROM collection_tasks WHERE project_id=?", project.id)?.n);
  assert.ok(first > 0);
  assert.equal(second, first);
  assert.equal(Number(queryOne<{ n: number }>("SELECT COUNT(*) n FROM research_topics WHERE project_id=?", project.id)?.n), 6);
});

const common = [
  "Revenue reached EUR 153.2 billion and adjusted margin was 12.6%.",
  "Electric vehicle demand grew while battery investment supported electrification.",
  "Market share and vehicle deliveries strengthened the competitive position.",
  "The passenger cars segment improved profit and free cash flow.",
  "Customer orders showed resilient consumer demand despite affordability pressure.",
  "Supply chain risk and regulation created uncertainty and potential impairment.",
  "Software investment and new model launches created an opportunity for growth.",
].join(" ").repeat(8);

test("publication requires a delivered report with no open review items", async () => {
  const { createProject, addDocument, getProject } = await import("../lib/db");
  const { runPipeline } = await import("../lib/pipeline");
  const { publishSnapshot } = await import("../lib/research");
  const project = createProject({ name: "Publication gate", objective: "Check that publication is gated.", geography: "Europe" });
  assert.throws(() => publishSnapshot(project.id, "# Draft report\n\nNot run yet."), /Run the pipeline and resolve every review item before publishing/);
  addDocument({ projectId: project.id, company: "Alpha Motors", year: 2024, filename: "a.pdf", path: "a.pdf", pages: 10, text: common });
  addDocument({ projectId: project.id, company: "Beta Auto", year: 2024, filename: "b.pdf", path: "b.pdf", pages: 10, text: common.replaceAll("153.2", "140.1") });
  await runPipeline(project.id);
  assert.equal(getProject(project.id)!.status, "complete");
  assert.equal(publishSnapshot(project.id, "# Final report\n\nApproved."), 1);
  assert.equal(publishSnapshot(project.id, "# Final report\n\nApproved again."), 2);
});

test("a saved draft gives way to a report regenerated after it", async () => {
  const { createProject, addDocument } = await import("../lib/db");
  const { runPipeline } = await import("../lib/pipeline");
  const { currentDraft, saveDraft } = await import("../lib/research");
  const project = createProject({ name: "Draft freshness", objective: "Check that a rerun replaces an older draft.", geography: "Europe" });
  assert.equal(currentDraft(project.id), null);
  addDocument({ projectId: project.id, company: "Alpha Motors", year: 2024, filename: "a.pdf", path: "a.pdf", pages: 10, text: common });
  addDocument({ projectId: project.id, company: "Beta Auto", year: 2024, filename: "b.pdf", path: "b.pdf", pages: 10, text: common });
  await runPipeline(project.id);
  saveDraft(project.id, "# Edited draft\n\nAnalyst wording that predates the rerun.");
  assert.deepEqual(currentDraft(project.id), { content: "# Edited draft\n\nAnalyst wording that predates the rerun.", outdatedDraft: false });
  await new Promise(resolve => setTimeout(resolve, 5));
  await runPipeline(project.id);
  const after = currentDraft(project.id)!;
  assert.equal(after.outdatedDraft, true);
  assert.match(after.content, /^# Draft freshness/);
});

test("file evidence is versioned and private URL ingestion is blocked", async () => {
  const { createProject, queryOne } = await import("../lib/db");
  const { ingestFileSource, ingestUrl } = await import("../lib/research");
  const project = createProject({ name: "Evidence", objective: "Compare evidence", geography: "Global" });
  const source = ingestFileSource(project.id, { title: "responses.csv", kind: "csv", content: "segment,demand\nFleet,42" });
  assert.equal(source.status, "pending");
  assert.equal(Number(queryOne<{ n: number }>("SELECT COUNT(*) n FROM source_versions WHERE source_id=?", source.id)?.n), 1);
  await assert.rejects(ingestUrl(project.id, "http://127.0.0.1:3000/private"), /Private, loopback and link-local URLs are blocked/);
});
