import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { gapLines, rankByCompany, roundRobin, themeGaps } from "../lib/themes";
import { isTabular } from "../lib/text";

// Isolated database and no LLM, set before lib/db is imported.
process.env.AXON_DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), "axon-themes-"));
delete process.env.OPENAI_API_KEY;
delete process.env.GEMINI_API_KEY;
delete process.env.LLM_PROVIDER;

const row = (company: string, content: string) => ({ company, content });

test("round robin takes one passage per company per round", () => {
  const rows = [...Array.from({ length: 5 }, (_, i) => row("A", `risk and regulation and tariff ${i}`)), row("B", "risk only"), row("C", "a tariff")];
  const ranked = rankByCompany(rows, ["risk", "regulation", "tariff"]);
  assert.deepEqual([...ranked.keys()], ["A", "B", "C"], "companies ordered by their best passage");
  const picked = roundRobin(ranked, 6);
  assert.deepEqual(picked.slice(0, 3).map(x => x.company), ["A", "B", "C"]);
  assert.equal(picked.length, 6);
  assert.equal(new Set(picked).size, 6, "no passage is picked twice");
});

test("gaps name empty themes and companies without evidence", () => {
  const ranked = { Risks: new Map<string, unknown[]>(), Segments: new Map([["A", [1]]]), Opportunities: new Map([["A", [1]], ["B", [1]], ["C", [1]]]) };
  const gaps = themeGaps(ranked, ["A", "B", "C"]);
  assert.deepEqual(gaps, [{ theme: "Risks", missing: ["A", "B", "C"], empty: true }, { theme: "Segments", missing: ["B", "C"], empty: false }]);
  assert.deepEqual(gapLines(gaps), ["No evidence was found for Risks.", "Segments has no supporting passages for B, C."]);
  // A single-company project only ever reports empty themes.
  assert.deepEqual(themeGaps({ Segments: new Map([["A", [1]]]) }, ["A"]), []);
});

test("offline insights quote every company that has evidence, without table text", async () => {
  const { createProject, addDocument, getProject, queryAll } = await import("../lib/db");
  const { runPipeline } = await import("../lib/pipeline");
  const project = createProject({ name: "Balanced evidence", objective: "Check that one company cannot crowd out another.", geography: "Europe" });
  const dominant = [
    "Group revenue, operating margin and net profit improved while EBIT and cash flow rose and return on sales held.",
    "Electric deliveries rose as battery-electric and BEV charging capacity expanded under the electrification plan.",
    "Key figures (€ million) 120,500 98,700 +4.1% 12,400 11,900 +3.2% 6,100 5,800",
  ].join(" ").repeat(10);
  addDocument({ projectId: project.id, company: "Alpha Motors", year: 2024, filename: "a.pdf", path: "a.pdf", pages: 20, text: dominant });
  addDocument({ projectId: project.id, company: "Beta Auto", year: 2024, filename: "b.pdf", path: "b.pdf", pages: 2,
    text: "Beta Auto grew revenue in its home market this year. Beta Auto launched its first battery model for city buyers." });
  await runPipeline(project.id);

  const companyOf = new Map(queryAll<{ id: string; company: string }>("SELECT e.id,d.company FROM evidence e JOIN documents d ON d.id=e.document_id WHERE e.project_id=?", project.id).map(r => [r.id, r.company]));
  const insights = getProject(project.id)!.insights;
  for (const category of ["Financial performance", "Electrification"]) {
    const insight = insights.find(x => x.category === category)!;
    assert.deepEqual([...new Set(insight.evidence_ids.map(id => companyOf.get(id)))].sort(), ["Alpha Motors", "Beta Auto"], category);
  }
  for (const insight of insights) assert.equal(isTabular(insight.body), false, insight.body);
});
