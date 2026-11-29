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
  assert.equal(Number(queryOne<{ n: number }>("SELECT COUNT(*) n FROM research_topics WHERE project_id=?", project.id)?.n), 7, "one topic per research theme");
});

test("plan readiness and demand come from the run and the survey", async () => {
  const { createProject, addDocument, queryAll } = await import("../lib/db");
  const { runPipeline } = await import("../lib/pipeline");
  const { createSurvey, generatePlan, publishSurvey, submitSurvey } = await import("../lib/research");
  const project = createProject({ name: "Planner data", objective: "Rank topics by demand and evidence.", geography: "Europe" });
  const withoutRisk = common.replaceAll("Supply chain risk and regulation created uncertainty and potential impairment.", "");
  addDocument({ projectId: project.id, company: "Alpha Motors", year: 2024, filename: "a.pdf", path: "a.pdf", pages: 10, text: common });
  addDocument({ projectId: project.id, company: "Beta Auto", year: 2024, filename: "b.pdf", path: "b.pdf", pages: 10, text: withoutRisk.replaceAll("153.2", "140.1") });
  await runPipeline(project.id);
  const survey = createSurvey(project.id, { title: "Topic priorities", questions: [{ type: "multiple", label: "Which topics matter?", options: ["Risks", "Financial performance"] }] });
  const token = publishSurvey(project.id, survey.id), question = survey.questions![0];
  submitSurvey(token, { [question.id]: ["Risks", "Financial performance"] });
  submitSurvey(token, { [question.id]: ["Risks"] });

  generatePlan(project.id);
  const topics = new Map(queryAll<{ name: string; demand: number; readiness: number }>("SELECT name,demand,readiness FROM research_topics WHERE project_id=?", project.id).map(t => [t.name, t]));
  assert.deepEqual([topics.get("Risks")!.readiness, topics.get("Financial performance")!.readiness], [50, 100]);
  assert.deepEqual([topics.get("Risks")!.demand, topics.get("Financial performance")!.demand, topics.get("Electrification")!.demand], [100, 50, 0]);
  const tasks = queryAll<{ title: string }>("SELECT title FROM collection_tasks WHERE project_id=?", project.id).map(t => t.title);
  assert.ok(tasks.includes("Collect Risks evidence for Beta Auto"), tasks.join("; "));
  assert.ok(!tasks.some(t => t.startsWith("Collect Financial performance")), "a fully covered theme needs no collection task");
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

test("a run with no coverage record never reads as fully ready", async () => {
  const { createProject, addDocument, execute, queryAll } = await import("../lib/db");
  const { runPipeline } = await import("../lib/pipeline");
  const { generatePlan } = await import("../lib/research");
  const project = createProject({ name: "No coverage record", objective: "Plan from a run that recorded no coverage.", geography: "Europe" });
  addDocument({ projectId: project.id, company: "Alpha Motors", year: 2024, filename: "a.pdf", path: "a.pdf", pages: 10, text: common });
  await runPipeline(project.id);
  // An interrupted run, or one from before coverage was recorded: evidence exists, but no gaps were stored.
  execute("UPDATE projects SET run_metrics=? WHERE id=?", JSON.stringify({ stages: {} }), project.id);
  generatePlan(project.id);
  const topics = queryAll<{ readiness: number }>("SELECT readiness FROM research_topics WHERE project_id=?", project.id);
  assert.equal(topics.length, 7);
  assert.ok(topics.every(t => t.readiness === 0), JSON.stringify(topics));
  assert.equal(queryAll("SELECT id FROM collection_tasks WHERE project_id=?", project.id).length, 7);
});

test("saving a draft for an unknown project answers 404, not a server error", async () => {
  const { POST } = await import("../app/api/reports/draft/route");
  const response = await POST(new Request("http://localhost/api/reports/draft", { method: "POST", headers: { "content-type": "application/json" },
    body: JSON.stringify({ projectId: crypto.randomUUID(), content: "# Draft\n\nLong enough to pass validation." }) }));
  assert.equal(response.status, 404);
  assert.deepEqual(await response.json(), { error: "Project not found" });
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
