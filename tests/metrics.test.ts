import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import type { AddressInfo } from "node:net";
import { buildMetrics, formatDuration } from "../lib/metrics";

// Isolated database and no real LLM, set before lib/db is imported.
process.env.AXON_DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), "axon-metrics-"));
delete process.env.OPENAI_API_KEY;
delete process.env.GEMINI_API_KEY;
delete process.env.LLM_PROVIDER;

const filler = "Electric vehicle demand grew while battery investment supported electrification across the passenger cars segment. Supply chain risk created uncertainty and growth opportunity. Customer orders and market share improved profit. ".repeat(6);
const conflicting = `Group revenues reached EUR 120.5 billion. ${filler} In the income statement, group revenues were EUR 98.7 billion. ${filler}`;
const base = { analyst: null, documents: 1, passages: 1, claims: 1, insights: [], evidenceIds: new Set<string>() };
const run = { stages: { collect: { startedAt: "2026-01-01T00:00:00.000Z", endedAt: "2026-01-01T00:00:02.000Z" }, deliver: { startedAt: "2026-01-01T00:01:00.000Z", endedAt: "2026-01-01T00:01:01.000Z" } } };
const decided = (durationSeconds?: number) => ({ type: "metric_conflict", status: "approved" as const, decision: { durationSeconds } });

test("formats durations", () => {
  assert.deepEqual([null, 400, 8800, 245_000, 14_280_000, -90_000].map(formatDuration), ["—", "400 ms", "8.8 s", "4 min 5 s", "3 h 58 min", "−1 min 30 s"]);
});

test("time saved subtracts pipeline and reviewer time, and is withheld until it means something", () => {
  const done = buildMetrics({ ...base, run, baselineMinutes: 10, workItems: [decided(30), decided(27)] });
  assert.equal(done.pipelineMs, 3000, "waiting between stages is not counted");
  assert.equal(done.reviewMs, 57_000);
  assert.equal(done.savedMs, 600_000 - 3000 - 57_000);
  assert.ok(buildMetrics({ ...base, run, baselineMinutes: 0.5, workItems: [decided(60)] }).savedMs! < 0);
  assert.equal(buildMetrics({ ...base, run, baselineMinutes: null, workItems: [] }).savedMs, null);
  assert.equal(buildMetrics({ ...base, run, baselineMinutes: 10, workItems: [{ type: "metric_conflict", status: "open", decision: null }] }).savedMs, null);
  assert.equal(buildMetrics({ ...base, run: null, baselineMinutes: 10, workItems: [] }).savedMs, null);
  const untimed = buildMetrics({ ...base, run, baselineMinutes: 10, workItems: [decided()] });
  assert.deepEqual([untimed.reviewMs, untimed.untimedDecisions], [null, 1]);
});

test("a run records stage times, review effort and the baseline, and puts them in the report", async () => {
  const { createProject, addDocument, getProject } = await import("../lib/db");
  const { runPipeline, resolveWorkItem, setBaseline } = await import("../lib/pipeline");
  const project = createProject({ name: "Metrics", objective: "Check that run metrics are recorded.", geography: "Europe" });
  addDocument({ projectId: project.id, company: "Gamma", year: 2024, filename: "g.pdf", path: "g.pdf", pages: 10, text: conflicting });
  addDocument({ projectId: project.id, company: "Delta", year: 2024, filename: "d.pdf", path: "d.pdf", pages: 10, text: `Market share strengthened the competitive position. ${filler}` });
  assert.equal(getProject(project.id)!.metrics.recorded, false);

  await runPipeline(project.id);
  let m = getProject(project.id)!.metrics;
  assert.equal(m.open, 1);
  assert.equal(m.stages.find(s => s.stage === "deliver")!.ms, null);
  const item = getProject(project.id)!.workItems[0];
  await resolveWorkItem(project.id, item.id, { action: "approve", selectedClaimId: (item.payload.options as Array<{ id: string }>)[0].id, durationSeconds: 42 });

  let result = getProject(project.id)!;
  m = result.metrics;
  const times = m.stages.flatMap(s => [s.startedAt!, s.endedAt!]);
  assert.ok(times.every(Boolean), "every stage has a start and an end");
  assert.deepEqual(times, [...times].sort(), "stages are recorded in order");
  assert.deepEqual([m.documents, m.passages, m.claims, m.conflicts, m.approved, m.rejected], [2, result.stats.cleanEvidence, result.stats.numericClaims, 1, 1, 0]);
  assert.equal(m.reviewMs, 42_000);
  assert.equal(m.traceableInsights, m.insights);
  assert.deepEqual([m.analystKind, m.droppedInsights], ["offline", null]);
  assert.match(result.report!.content, /### Run metrics/);
  assert.match(result.report!.content, /\| Stage: Deliver \| \d/);
  assert.match(result.report!.content, /\| Manual baseline \| Not entered \|/);

  await setBaseline(project.id, 240);
  result = getProject(project.id)!;
  assert.equal(result.metrics.savedMs, 240 * 60_000 - result.metrics.pipelineMs! - 42_000);
  assert.match(result.report!.content, /\| Manual baseline \| 4 h 0 min \|/);

  await runPipeline(project.id);
  m = getProject(project.id)!.metrics;
  assert.deepEqual([m.reviewMs, m.carriedOver, m.baselineMinutes], [42_000, 1, 240]);
});

test("insights citing invented evidence are dropped and counted", async () => {
  const server = http.createServer((request, response) => {
    let body = "";
    request.on("data", chunk => body += chunk);
    request.on("end", () => {
      const id = (JSON.parse(body) as { messages: Array<{ content: string }> }).messages[1].content.match(/\[([0-9a-f-]{36})\]/)![1];
      const insight = (title: string, evidence_ids: string[]) => ({ category: "Risks", title, body: "Body", confidence: 0.8, evidence_ids });
      const content = JSON.stringify({ insights: [insight("Valid", [id]), insight("Invented", ["nope", "also-nope"]), insight("Mixed", [id, "nope"])] });
      response.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify({ choices: [{ message: { content } }] }));
    });
  });
  await new Promise<void>(resolve => server.listen(0, "127.0.0.1", resolve));
  Object.assign(process.env, { OPENAI_API_KEY: "test", OPENAI_BASE_URL: `http://127.0.0.1:${(server.address() as AddressInfo).port}/v1` });
  try {
    const { createProject, addDocument, getProject } = await import("../lib/db");
    const { runPipeline } = await import("../lib/pipeline");
    const project = createProject({ name: "Citations", objective: "Check citation counting for LLM insights.", geography: "Europe" });
    addDocument({ projectId: project.id, company: "Alpha", year: 2024, filename: "a.pdf", path: "a.pdf", pages: 4, text: filler });
    await runPipeline(project.id);
    const m = getProject(project.id)!.metrics;
    assert.deepEqual([m.analystKind, m.insights, m.traceableInsights, m.droppedInsights, m.removedCitations], ["llm", 2, 2, 1, 3]);
  } finally { server.closeAllConnections(); server.close(); }
});
