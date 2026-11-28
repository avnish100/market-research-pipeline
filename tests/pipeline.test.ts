import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

test("runs documents through evidence, analysis and deliverable stages", async () => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), "axon-test-"));
  process.env.AXON_DATA_DIR = directory;
  delete process.env.OPENAI_API_KEY;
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
  for (const item of result.workItems.filter(x => x.status === "open")) await resolveWorkItem(project.id, item.id, { action: "approve", note: "Accepted for test" });
  result = getProject(project.id)!;
  assert.equal(result.status, "complete");
  assert.equal(result.progress, 100);
  assert.match(result.report?.content || "", /Source register/);
  assert.match(result.report?.content || "", /Alpha Motors/);
});
