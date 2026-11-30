import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

process.env.AXON_DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), "axon-health-test-"));

const reportText = [
  "Revenue and operating profit improved with stronger cash flow and margin.",
  "Electric vehicle deliveries, battery investment and charging supported electrification.",
  "Market share, customer demand and passenger car segments remained competitive.",
  "Supply chain risk, tariffs and regulation created uncertainty.",
  "Software investment and new launches created growth opportunities.",
].join(" ").repeat(20);

test("evidence health uses typed OpenAI decisions and persists gaps", async () => {
  const { createProject, addDocument, queryOne } = await import("../lib/db");
  const { runEvidenceHealth, DECISIONS_MODEL } = await import("../lib/evidence-health");
  const project = createProject({ name: "Health controls", objective: "Compare automotive competitors and sector risks", geography: "Europe" });
  addDocument({ projectId: project.id, company: "Alpha Motors", year: new Date().getUTCFullYear() - 1, filename: "alpha.pdf", path: "alpha.pdf", pages: 20, text: reportText });

  const before = global.fetch;
  process.env.OPENAI_API_KEY = "test-key";
  let requestBody: Record<string, unknown> = {};
  global.fetch = (async (_input: string | URL | Request, init?: RequestInit) => {
    requestBody = JSON.parse(String(init?.body));
    const questions = requestBody.questions as Array<{ name: string }>;
    const answers = questions.map(question => ({ type: "score", name: question.name,
      score: question.name.startsWith("quality") ? 4 : question.name.startsWith("relevance") ? 3 : 2,
      confidence: 0.84, probabilities: [] }));
    return new Response(JSON.stringify({ model: DECISIONS_MODEL, answers }), { status: 200, headers: { "content-type": "application/json" } });
  }) as typeof fetch;
  try {
    const health = await runEvidenceHealth(project.id, "Test assessment");
    assert.equal(health.run?.method, "decisions");
    assert.equal(health.run?.summary.decisionsModel, DECISIONS_MODEL);
    assert.equal(health.sources.length, 1);
    assert.equal(health.sources[0].relevance_score, 75);
    assert.equal(health.sources[0].completeness_score, 50);
    assert.equal(health.sources[0].confidence, 0.84);
    assert.ok(health.gaps.some(gap => gap.topic === "Theme coverage"), JSON.stringify(health.gaps));
    assert.equal(requestBody.model, DECISIONS_MODEL);
    const content = ((requestBody.input as Array<{ content: Array<{ type: string }> }>)[0]).content;
    assert.ok(content.some(part => part.type === "input_json"), "structured source evidence is sent as input_json");
    assert.equal(Number(queryOne<{ n: number }>("SELECT COUNT(*) n FROM source_assessments WHERE project_id=?", project.id)?.n), 1);
    assert.equal(Object.getPrototypeOf(health.trend[0]), Object.prototype, "Server Component data must contain plain objects");
    assert.doesNotThrow(() => structuredClone(health));
  } finally {
    global.fetch = before;
    delete process.env.OPENAI_API_KEY;
  }
});

test("evidence health remains usable without an API key and labels the fallback", async () => {
  const { createProject, addDocument } = await import("../lib/db");
  const { runEvidenceHealth } = await import("../lib/evidence-health");
  const project = createProject({ name: "Offline health", objective: "Assess automotive performance", geography: "Global" });
  addDocument({ projectId: project.id, company: "Beta Auto", year: new Date().getUTCFullYear(), filename: "beta.pdf", path: "beta.pdf", pages: 10, text: reportText });
  delete process.env.OPENAI_API_KEY;
  const health = await runEvidenceHealth(project.id);
  assert.equal(health.run?.method, "deterministic");
  assert.equal(health.sources[0].method, "deterministic");
  assert.ok(health.sources[0].overall_score > 0);
});
