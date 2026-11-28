import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import type { AddressInfo } from "node:net";

// Isolated database; the "LLM" is a local fake server, so nothing leaves the machine.
process.env.AXON_DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), "axon-fallback-"));
delete process.env.GEMINI_API_KEY;
delete process.env.LLM_PROVIDER;

const text = "Revenue reached EUR 10.0 billion. Electric vehicle demand grew while battery investment supported electrification. Supply chain risk created uncertainty. ".repeat(10);

test("a busy or slow model is replaced by the next one, and the run records which analyst wrote the insights", async () => {
  const asked: string[] = [];
  let healthy = true;
  const server = http.createServer((request, response) => {
    let body = "";
    request.on("data", chunk => body += chunk);
    request.on("end", () => {
      const { model, messages } = JSON.parse(body) as { model: string; messages: Array<{ content: string }> };
      asked.push(model);
      if (model === "slow") return; // never answers
      if (model === "busy" || !healthy) { response.writeHead(503).end(); return; }
      const id = messages[1].content.match(/\[([0-9a-f-]{36})\]/)![1];
      const content = JSON.stringify({ insights: [{ category: "Risks", title: "From the backup", body: "Body", confidence: 0.8, evidence_ids: [id] }] });
      response.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify({ choices: [{ message: { content } }] }));
    });
  });
  await new Promise<void>(resolve => server.listen(0, "127.0.0.1", resolve));
  Object.assign(process.env, { OPENAI_API_KEY: "test", OPENAI_BASE_URL: `http://127.0.0.1:${(server.address() as AddressInfo).port}/v1`, OPENAI_MODEL: "busy", OPENAI_FALLBACK_MODELS: "slow,good", LLM_TIMEOUT_MS: "500" });
  try {
    const { createProject, addDocument, getProject } = await import("../lib/db");
    const { runPipeline } = await import("../lib/pipeline");
    const project = createProject({ name: "Fallback", objective: "Check model fallback behaviour.", geography: "Europe" });
    addDocument({ projectId: project.id, company: "Alpha", year: 2024, filename: "a.pdf", path: "a.pdf", pages: 2, text });

    await runPipeline(project.id);
    assert.deepEqual(asked, ["busy", "slow", "good"]);
    assert.deepEqual(getProject(project.id)!.insights.map(x => x.title), ["From the backup"]);
    assert.equal(getProject(project.id)!.analyst, "OpenAI (good) after busy returned 503, slow timed out");

    healthy = false;
    await runPipeline(project.id);
    assert.match(getProject(project.id)!.analyst!, /^Offline analyst \(LLM unavailable: busy returned 503/);
    assert.ok(getProject(project.id)!.insights.length > 0);
  } finally { server.closeAllConnections(); server.close(); }
});
