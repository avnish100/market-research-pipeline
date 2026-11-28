import OpenAI from "openai";
import { execute, queryAll, queryOne, touchProject, transaction } from "./db";
import { extractNumericClaims, fingerprint, isNoise, similarity, splitEvidence } from "./text";

type SourceDocument = { id: string; company: string; year: number; raw_text: string; pages: number };
type Evidence = { id: string; document_id: string; content: string; confidence: number; company: string; year: number };
type Claim = { id: string; evidence_id: string; company: string; metric: string; value: number; unit: string; year: number };

const categories: Record<string, string[]> = {
  "Financial performance": ["revenue", "margin", "profit", "ebit", "cash flow", "return on sales", "earnings"],
  "Electrification": ["electric", "bev", "battery", "charging", "electrification", "zero-emission"],
  "Competitive position": ["market share", "deliveries", "sales volume", "competition", "position", "premium"],
  "Segments": ["segment", "passenger cars", "commercial vehicles", "mobility", "financial services"],
  "Consumer demand": ["demand", "customer", "orders", "consumer", "pricing", "affordability"],
  "Risks": ["risk", "uncertainty", "shortage", "regulation", "tariff", "supply chain", "impairment"],
  "Opportunities": ["opportunity", "growth", "expansion", "launch", "investment", "software", "autonomous"],
};

export async function runPipeline(projectId: string) {
  const documents = queryAll<SourceDocument>("SELECT id,company,year,raw_text,pages FROM documents WHERE project_id=?", projectId);
  if (!documents.length) throw new Error("Upload at least one PDF before starting the pipeline.");

  execute("DELETE FROM evidence WHERE project_id=?", projectId);
  execute("DELETE FROM work_items WHERE project_id=?", projectId);
  execute("DELETE FROM insights WHERE project_id=?", projectId);
  execute("DELETE FROM reports WHERE project_id=?", projectId);

  touchProject(projectId, { status: "running", stage: "collect", progress: 10 });
  collect(projectId, documents);
  touchProject(projectId, { stage: "clean", progress: 28 });
  clean(projectId);
  touchProject(projectId, { stage: "validate", progress: 46 });
  validate(projectId);
  touchProject(projectId, { stage: "analyze", progress: 64 });
  await analyze(projectId);
  touchProject(projectId, { stage: "structure", progress: 82 });
  createCoverageReview(projectId, documents);

  const open = queryOne<{ n: number }>("SELECT COUNT(*) n FROM work_items WHERE project_id=? AND status='open'", projectId)?.n || 0;
  if (open > 0) touchProject(projectId, { status: "review", stage: "structure", progress: 88 });
  else await finalizeProject(projectId);
}

function collect(projectId: string, documents: SourceDocument[]) {
  const now = new Date().toISOString();
  transaction(() => {
    for (const doc of documents) {
      const chunks = splitEvidence(doc.raw_text);
      chunks.forEach((content, index) => {
        const page = Math.max(1, Math.ceil(((index + 1) / Math.max(chunks.length, 1)) * Math.max(doc.pages, 1)));
        execute(`INSERT INTO evidence (id,project_id,document_id,page,content,normalized,fingerprint,is_noise,confidence,created_at) VALUES (?,?,?,?,?,?,?,?,?,?)`,
          crypto.randomUUID(), projectId, doc.id, page, content, content.toLowerCase(), fingerprint(content), 0, 0.72, now);
      });
    }
  });
}

function clean(projectId: string) {
  const rows = queryAll<{ id: string; content: string; fingerprint: string }>("SELECT id,content,fingerprint FROM evidence WHERE project_id=?", projectId);
  const seen = new Set<string>();
  transaction(() => {
    for (const row of rows) {
      const noise = isNoise(row.content) || seen.has(row.fingerprint);
      seen.add(row.fingerprint);
      if (noise) execute("UPDATE evidence SET is_noise=1,confidence=0.2 WHERE id=?", row.id);
    }
  });
}

function validate(projectId: string) {
  execute("DELETE FROM claims WHERE project_id=?", projectId);
  const evidence = queryAll<Evidence>(`SELECT e.id,e.document_id,e.content,e.confidence,d.company,d.year FROM evidence e JOIN documents d ON d.id=e.document_id WHERE e.project_id=? AND e.is_noise=0`, projectId);
  transaction(() => {
    for (const row of evidence) {
      for (const claim of extractNumericClaims(row.content)) {
        execute(`INSERT INTO claims (id,project_id,evidence_id,company,metric,value,unit,year,confidence) VALUES (?,?,?,?,?,?,?,?,?)`,
          crypto.randomUUID(), projectId, row.id, row.company, claim.metric, claim.value, claim.unit, row.year, 0.78);
      }
    }
  });
  findConflicts(projectId);
}

function findConflicts(projectId: string) {
  const claims = queryAll<Claim>("SELECT id,evidence_id,company,metric,value,unit,year FROM claims WHERE project_id=?", projectId);
  const created = new Set<string>();
  for (let i = 0; i < claims.length; i++) for (let j = i + 1; j < claims.length; j++) {
    const a = claims[i], b = claims[j];
    if (a.company !== b.company || a.year !== b.year || a.unit !== b.unit || similarity(a.metric, b.metric) < 0.55) continue;
    const delta = Math.abs(a.value - b.value) / Math.max(Math.abs(a.value), Math.abs(b.value), 1);
    const key = [a.company, a.year, a.metric.toLowerCase().slice(0, 18)].join("|");
    if (delta > 0.025 && !created.has(key)) {
      created.add(key);
      execute(`INSERT INTO work_items (id,project_id,type,title,description,priority,status,payload,created_at) VALUES (?,?,?,?,?,?,?,?,?)`,
        crypto.randomUUID(), projectId, "metric_conflict", `${a.company}: conflicting ${a.metric.trim()} values`,
        `Two source passages report ${a.value} ${a.unit} and ${b.value} ${b.unit} for ${a.year}. Select the value that should be used in the report.`,
        delta > 0.1 ? "high" : "medium", "open", JSON.stringify({ options: [a, b] }), new Date().toISOString());
    }
  }
}

async function analyze(projectId: string) {
  const evidence = queryAll<Evidence>(`SELECT e.id,e.content,e.confidence,d.company,d.year FROM evidence e JOIN documents d ON d.id=e.document_id WHERE e.project_id=? AND e.is_noise=0`, projectId);
  const selected: Record<string, Evidence[]> = {};
  for (const [category, keywords] of Object.entries(categories)) {
    selected[category] = evidence.map(row => ({ row, score: keywords.reduce((n, key) => n + (row.content.toLowerCase().includes(key) ? 1 : 0), 0) }))
      .filter(x => x.score > 0).sort((a, b) => b.score - a.score).slice(0, 6).map(x => x.row);
  }

  if (process.env.OPENAI_API_KEY) {
    try { await llmAnalyze(projectId, selected); return; }
    catch (error) { console.error("LLM analysis failed; using deterministic analyst", error); }
  }
  deterministicAnalyze(projectId, selected);
}

function deterministicAnalyze(projectId: string, selected: Record<string, Evidence[]>) {
  const now = new Date().toISOString();
  for (const [category, rows] of Object.entries(selected)) {
    if (!rows.length) continue;
    const companies = [...new Set(rows.map(x => x.company))];
    const sentences = rows.slice(0, 3).map(x => x.content.split(/(?<=[.!?])\s/)[0]).join(" ");
    execute(`INSERT INTO insights (id,project_id,category,title,body,confidence,evidence_ids,created_at) VALUES (?,?,?,?,?,?,?,?)`,
      crypto.randomUUID(), projectId, category, `${category} signal across ${companies.join(", ")}`, sentences.slice(0, 1200), Math.min(0.9, 0.58 + rows.length * 0.04), JSON.stringify(rows.slice(0, 3).map(x => x.id)), now);
  }
}

async function llmAnalyze(projectId: string, selected: Record<string, Evidence[]>) {
  const client = new OpenAI({ apiKey: process.env.OPENAI_API_KEY });
  const pack = Object.entries(selected).flatMap(([category, rows]) => rows.map(row => `[${row.id}] ${category} | ${row.company} ${row.year}: ${row.content}`)).join("\n").slice(0, 60000);
  const completion = await client.chat.completions.create({
    model: process.env.OPENAI_MODEL || "gpt-5-mini",
    response_format: { type: "json_object" },
    messages: [
      { role: "system", content: "You are an automotive market research analyst. Return JSON with an insights array. Each insight must contain category, title, body, confidence (0-1), and evidence_ids. Use only supplied evidence, cite at least one exact evidence id, distinguish facts from inference, and avoid investment advice." },
      { role: "user", content: `Produce 5-8 comparative insights across financials, electrification, segments, demand, risks and opportunities. Evidence:\n${pack}` },
    ],
  });
  const parsed = JSON.parse(completion.choices[0]?.message?.content || "{}") as { insights?: Array<{ category: string; title: string; body: string; confidence: number; evidence_ids: string[] }> };
  const validEvidence = new Set(Object.values(selected).flat().map(x => x.id));
  const now = new Date().toISOString();
  for (const insight of parsed.insights || []) {
    const ids = (insight.evidence_ids || []).filter(id => validEvidence.has(id));
    if (!ids.length) continue;
    execute(`INSERT INTO insights (id,project_id,category,title,body,confidence,evidence_ids,created_at) VALUES (?,?,?,?,?,?,?,?)`,
      crypto.randomUUID(), projectId, insight.category.slice(0, 80), insight.title.slice(0, 180), insight.body.slice(0, 1800), Math.max(0, Math.min(1, insight.confidence)), JSON.stringify(ids), now);
  }
}

function createCoverageReview(projectId: string, documents: SourceDocument[]) {
  const insights = queryOne<{ n: number }>("SELECT COUNT(*) n FROM insights WHERE project_id=?", projectId)?.n || 0;
  if (documents.length < 2) {
    execute(`INSERT INTO work_items (id,project_id,type,title,description,priority,status,payload,created_at) VALUES (?,?,?,?,?,?,?,?,?)`,
      crypto.randomUUID(), projectId, "coverage", "Competitor coverage is limited", "Only one company is represented. Approve a single-company report or upload another annual report and rerun.", "high", "open", JSON.stringify({ documentCount: documents.length }), new Date().toISOString());
  }
  if (insights < 4) {
    execute(`INSERT INTO work_items (id,project_id,type,title,description,priority,status,payload,created_at) VALUES (?,?,?,?,?,?,?,?,?)`,
      crypto.randomUUID(), projectId, "coverage", "Evidence coverage is sparse", `Only ${insights} research themes have sufficient supporting text. Approve with this limitation or add more reports.`, "medium", "open", JSON.stringify({ insightCount: insights }), new Date().toISOString());
  }
}

export async function resolveWorkItem(projectId: string, itemId: string, decision: { action: "approve" | "reject"; selectedClaimId?: string; note?: string }) {
  const item = queryOne<{ id: string }>("SELECT id FROM work_items WHERE id=? AND project_id=? AND status='open'", itemId, projectId);
  if (!item) throw new Error("Open review item not found.");
  execute("UPDATE work_items SET status=?,decision=?,resolved_at=? WHERE id=?", decision.action === "approve" ? "approved" : "rejected", JSON.stringify(decision), new Date().toISOString(), itemId);
  const remaining = queryOne<{ n: number }>("SELECT COUNT(*) n FROM work_items WHERE project_id=? AND status='open'", projectId)?.n || 0;
  if (remaining === 0) await finalizeProject(projectId);
}

export async function finalizeProject(projectId: string) {
  const { buildReport } = await import("./report");
  touchProject(projectId, { status: "running", stage: "deliver", progress: 94 });
  const content = buildReport(projectId);
  execute("INSERT INTO reports (project_id,content,created_at) VALUES (?,?,?) ON CONFLICT(project_id) DO UPDATE SET content=excluded.content,created_at=excluded.created_at", projectId, content, new Date().toISOString());
  touchProject(projectId, { status: "complete", stage: "deliver", progress: 100 });
}
