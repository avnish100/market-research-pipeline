import OpenAI from "openai";
import { execute, queryAll, queryOne, touchProject, transaction } from "./db";
import { extractNumericClaims, fingerprint, isNoise, isTabular, normalizeText, similarity, splitEvidence } from "./text";
import { KPIS, claimUnitFor, extractKpis, isAdjusted, kpiForMetric } from "./kpis";
import { parseJsonReply, resolveLlm, type LlmConfig } from "./llm";
import type { RunRecord, Stage } from "./types";
import { THEMES, gapLines, rankByCompany, roundRobin, themeGaps } from "./themes";
import { runEvidenceHealth } from "./evidence-health";

type SourceDocument = { id: string; company: string; year: number; raw_text: string; pages: number };
type Evidence = { id: string; document_id: string; content: string; confidence: number; company: string; year: number };
/** kpi, currency and base_value are absent from conflict payloads written before KPI keys existed. */
type Claim = { id: string; evidence_id: string; company: string; metric: string; value: number; unit: string; year: number; kpi?: string | null; currency?: string | null; base_value?: number | null };
type ConflictPayload = { kpi?: string; options: Claim[]; values?: number[] };
type ResolvedConflict = { status: "approved" | "rejected"; payload: string; decision: string | null; resolved_at: string | null };
type ReviewDecision = { action: "approve" | "reject"; selectedClaimId?: string; note?: string; durationSeconds?: number };
type CitationCounts = { droppedInsights: number; removedCitations: number };

const categories: Record<string, string[]> = Object.fromEntries(THEMES.map(t => [t.name, t.keywords]));

export async function runPipeline(projectId: string) {
  const documents = queryAll<SourceDocument>("SELECT id,company,year,raw_text,pages FROM documents WHERE project_id=?", projectId);
  if (!documents.length) throw new Error("Upload at least one PDF before starting the pipeline.");

  execute("DELETE FROM evidence WHERE project_id=?", projectId);
  // Resolved conflicts survive until findConflicts has re-applied them to the new run.
  execute("DELETE FROM work_items WHERE project_id=? AND (type<>'metric_conflict' OR status='open')", projectId);
  execute("DELETE FROM insights WHERE project_id=?", projectId);
  execute("DELETE FROM reports WHERE project_id=?", projectId);
  setAnalyst(projectId, null);
  execute("UPDATE projects SET run_metrics=? WHERE id=?", JSON.stringify({ stages: {}, events: [{ id: crypto.randomUUID(), at: new Date().toISOString(), stage: "collect", kind: "progress", message: `Orchestrator queued 6 workers for ${documents.length} document${documents.length === 1 ? "" : "s"}.` }] } satisfies RunRecord), projectId);

  touchProject(projectId, { status: "running", stage: "collect", progress: 10 });
  await timed(projectId, "collect", () => collect(projectId, documents));
  touchProject(projectId, { stage: "clean", progress: 28 });
  await timed(projectId, "clean", () => clean(projectId));
  touchProject(projectId, { stage: "validate", progress: 46 });
  await timed(projectId, "validate", () => validate(projectId, documents));
  touchProject(projectId, { stage: "analyze", progress: 64 });
  await timed(projectId, "analyze", () => analyze(projectId));
  touchProject(projectId, { stage: "structure", progress: 82 });
  await timed(projectId, "structure", () => createCoverageReview(projectId, documents));

  const open = queryOne<{ n: number }>("SELECT COUNT(*) n FROM work_items WHERE project_id=? AND status='open'", projectId)?.n || 0;
  if (open > 0) {
    addEvent(projectId, "structure", "human", `Pipeline paused for ${open} human decision${open === 1 ? "" : "s"}.`);
    touchProject(projectId, { status: "review", stage: "structure", progress: 88 });
  }
  else await finalizeProject(projectId);
  try {
    await runEvidenceHealth(projectId, "Research pipeline completed");
  } catch (error) {
    addEvent(projectId, "structure", "warning", `Evidence health scoring could not complete: ${error instanceof Error ? error.message : "unknown error"}.`);
  }
}

function updateRun(projectId: string, change: (run: RunRecord) => void) {
  const stored = queryOne<{ run_metrics: string | null }>("SELECT run_metrics FROM projects WHERE id=?", projectId)?.run_metrics;
  const run: RunRecord = stored ? JSON.parse(stored) as RunRecord : { stages: {} };
  change(run);
  execute("UPDATE projects SET run_metrics=? WHERE id=?", JSON.stringify(run), projectId);
}

function addEvent(projectId: string, stage: Stage, kind: NonNullable<RunRecord["events"]>[number]["kind"], message: string) {
  updateRun(projectId, run => {
    run.events = [...(run.events ?? []), { id: crypto.randomUUID(), at: new Date().toISOString(), stage, kind, message }].slice(-40);
  });
}

function stageMessage(projectId: string, stage: Stage, complete: boolean) {
  if (!complete) return ({ collect: "Opening PDFs and preserving page provenance.", clean: "Normalizing extracted text and scoring duplicate or boilerplate passages.", validate: "Extracting KPIs, normalizing units and comparing repeated values.", analyze: "Ranking evidence by research theme and preparing the analyst context.", structure: "Checking coverage and assembling the human review queue.", deliver: "Composing validated figures, insights, caveats and audit history." } as Record<Stage, string>)[stage];
  if (stage === "collect") return `Created ${queryOne<{ n: number }>("SELECT COUNT(*) n FROM evidence WHERE project_id=?", projectId)?.n || 0} source-linked evidence passages.`;
  if (stage === "clean") return `Retained ${queryOne<{ n: number }>("SELECT COUNT(*) n FROM evidence WHERE project_id=? AND is_noise=0", projectId)?.n || 0} passages after noise filtering.`;
  if (stage === "validate") return `Validated ${queryOne<{ n: number }>("SELECT COUNT(*) n FROM claims WHERE project_id=?", projectId)?.n || 0} numeric claims and created exception checks.`;
  if (stage === "analyze") return `Accepted ${queryOne<{ n: number }>("SELECT COUNT(*) n FROM insights WHERE project_id=?", projectId)?.n || 0} evidence-backed insights.`;
  if (stage === "structure") return "Coverage checks complete; review work items are ready.";
  return "Report package assembled with sources and methodology record.";
}

/** Runs one stage and records when it started and ended; a stage that throws keeps only its start. */
async function timed(projectId: string, stage: Stage, work: () => void | Promise<void>) {
  const startedAt = new Date().toISOString();
  updateRun(projectId, run => { run.stages[stage] = { startedAt }; });
  addEvent(projectId, stage, "start", stageMessage(projectId, stage, false));
  await work();
  updateRun(projectId, run => { run.stages[stage] = { startedAt, endedAt: new Date().toISOString() }; });
  addEvent(projectId, stage, "success", stageMessage(projectId, stage, true));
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

/**
 * Stores two kinds of claims: figures stated in prose, and the headline KPIs the report reads from each document's own
 * tables (the KPI dictionary). Both carry the KPI they report, so the report's figures take part in the conflict check.
 * A KPI is attached to the clean passage that contains it; one that sits only in a passage marked as noise is not a
 * claim (the report still shows it, unchecked).
 */
function validate(projectId: string, documents: SourceDocument[]) {
  execute("DELETE FROM claims WHERE project_id=?", projectId);
  const evidence = queryAll<Evidence>(`SELECT e.id,e.document_id,e.content,e.confidence,d.company,d.year FROM evidence e JOIN documents d ON d.id=e.document_id WHERE e.project_id=? AND e.is_noise=0`, projectId);
  const insert = (row: Evidence, claim: { metric: string; value: number; unit: string; currency: string | null; baseValue: number; kpi: string | null }, confidence: number) =>
    execute(`INSERT INTO claims (id,project_id,evidence_id,company,metric,value,unit,year,confidence,kpi,currency,base_value) VALUES (?,?,?,?,?,?,?,?,?,?,?,?)`,
      crypto.randomUUID(), projectId, row.id, row.company, claim.metric, claim.value, claim.unit, row.year, confidence, claim.kpi, claim.currency, claim.baseValue);
  transaction(() => {
    for (const doc of documents) {
      const passages = evidence.filter(row => row.document_id === doc.id);
      const headline = extractKpis(doc.raw_text);
      // Which KPIs this report states as adjusted figures: a prose statement must be of the same variant to be compared.
      const adjusted = new Set(headline.filter(kpi => isAdjusted(kpi.definition)).map(kpi => kpi.key));
      for (const row of passages) {
        for (const claim of extractNumericClaims(row.content)) {
          const variant = isAdjusted(claim.metric), kpi = kpiForMetric(claim.metric, claim.kind, variant);
          insert(row, { ...claim, kpi: kpi && adjusted.has(kpi) === variant ? kpi : null }, 0.78);
        }
      }
      for (const kpi of headline) {
        const def = KPIS.find(k => k.key === kpi.key)!;
        if (def.derived) continue;
        const quote = normalizeText(kpi.quote), passage = passages.find(row => row.content.includes(quote));
        if (!passage) continue;
        insert(passage, { metric: kpi.definition, value: kpi.value, unit: claimUnitFor(def.unit), currency: kpi.currency ?? null, baseValue: kpi.value, kpi: kpi.key }, 0.9);
      }
    }
  });
  findConflicts(projectId);
}

/** Above this relative spread two statements of one figure disagree; above HIGH_PRIORITY_SPREAD the item is high priority. */
const CONFLICT_SPREAD = 0.025, HIGH_PRIORITY_SPREAD = 0.1;
/** Prose labels this similar are treated as the same metric when a claim reports no headline KPI. */
const LABEL_SIMILARITY = 0.55;

const baseOf = (claim: Claim) => claim.base_value ?? claim.value;
const kindOf = (claim: Claim) => claim.unit === "%" ? "%" : /illion|^bn$|^mn$/.test(claim.unit) ? "money" : "units";
const spread = (values: number[]) => (Math.max(...values) - Math.min(...values)) / Math.max(Math.abs(Math.max(...values)), Math.abs(Math.min(...values)), 1);
const distinct = (values: number[]) => [...new Set(values)].sort((x, y) => x - y);
const figure = (claim: Claim) => `${claim.value} ${claim.unit}`;

/**
 * Flags figures that the sources state differently. Claims that report a headline KPI are grouped by company, year and
 * KPI and compared on their normalised value, so "€120.0 billion" and "€98,000 million" for revenue conflict, and every
 * distinct value becomes an option. Other claims keep the pairwise label-similarity check, within one kind of measure
 * and, where both state one, one currency. Earlier reviewer decisions carry over while the set of values is unchanged.
 */
function findConflicts(projectId: string) {
  const claims = queryAll<Claim>("SELECT id,evidence_id,company,metric,value,unit,year,kpi,currency,base_value FROM claims WHERE project_id=?", projectId);
  const earlier = new Map<string, ResolvedConflict>();
  for (const row of queryAll<ResolvedConflict>("SELECT status,payload,decision,resolved_at FROM work_items WHERE project_id=? AND type='metric_conflict' AND status<>'open'", projectId)) {
    const payload = JSON.parse(row.payload) as ConflictPayload;
    earlier.set(signatureOf(payload), row);
  }
  const conflicts = [...kpiConflicts(claims), ...labelConflicts(claims.filter(c => !c.kpi))];
  transaction(() => {
    execute("DELETE FROM work_items WHERE project_id=? AND type='metric_conflict'", projectId);
    for (const { title, payload } of conflicts) {
      const carried = carryOver(earlier.get(signatureOf(payload)), payload.options);
      const first = payload.options[0];
      execute(`INSERT INTO work_items (id,project_id,type,title,description,priority,status,payload,decision,created_at,resolved_at) VALUES (?,?,?,?,?,?,?,?,?,?,?)`,
        crypto.randomUUID(), projectId, "metric_conflict", title,
        `Source passages report ${payload.options.map(figure).join(", ")} for ${first.year}. Select the value that should be used in the report.`,
        spread(payload.values!) > HIGH_PRIORITY_SPREAD ? "high" : "medium", carried?.status || "open", JSON.stringify(payload), carried?.decision || null, new Date().toISOString(), carried?.resolvedAt || null);
    }
  });
}

type FoundConflict = { title: string; payload: ConflictPayload & { values: number[] } };

function kpiConflicts(claims: Claim[]): FoundConflict[] {
  const groups = new Map<string, Claim[]>();
  for (const claim of claims.filter(c => c.kpi)) {
    const key = [claim.company, claim.year, claim.kpi].join("|");
    groups.set(key, [...(groups.get(key) || []), claim]);
  }
  return [...groups.values()].flatMap(group => {
    const values = distinct(group.map(baseOf));
    if (values.length < 2 || spread(values) <= CONFLICT_SPREAD) return [];
    // One option per value, in the order the sources state them: the order carries no preference, unlike sorting.
    const options = group.filter((claim, i) => group.findIndex(other => baseOf(other) === baseOf(claim)) === i);
    const label = KPIS.find(k => k.key === group[0].kpi)?.label ?? group[0].metric;
    return [{ title: `${group[0].company}: conflicting figures for ${label}`, payload: { kpi: group[0].kpi!, options, values } }];
  });
}

function labelConflicts(claims: Claim[]): FoundConflict[] {
  const found: FoundConflict[] = [], created = new Set<string>();
  const comparable = (a: Claim, b: Claim) => a.company === b.company && a.year === b.year && kindOf(a) === kindOf(b)
    && (!a.currency || !b.currency || a.currency === b.currency) && similarity(a.metric, b.metric) >= LABEL_SIMILARITY;
  for (let i = 0; i < claims.length; i++) for (let j = i + 1; j < claims.length; j++) {
    const a = claims[i], b = claims[j], key = [a.company, a.year, a.metric.toLowerCase().slice(0, 18)].join("|");
    if (!comparable(a, b) || spread([baseOf(a), baseOf(b)]) <= CONFLICT_SPREAD || created.has(key)) continue;
    created.add(key);
    // Every value reported for this metric, so that a newly added figure reopens the review.
    const values = distinct(claims.filter(c => c === a || c === b || comparable(c, a) || comparable(c, b)).map(baseOf));
    found.push({ title: `${a.company}: conflicting ${a.metric.trim()} values`, payload: { options: [a, b], values } });
  }
  return found;
}

/** Identifies "the same conflict" across runs: KPI conflicts by KPI, others by their first label. */
function signatureOf(payload: ConflictPayload): string {
  const first = payload.options[0], values = payload.values || distinct(payload.options.map(baseOf));
  return payload.kpi ? JSON.stringify([first.company, first.year, "kpi", payload.kpi, values])
    : JSON.stringify([first.company, first.year, kindOf(first), first.metric.trim().toLowerCase(), values]);
}

/** Re-applies an earlier reviewer decision to the same conflict, pointing it at the new run's claim ids. */
function carryOver(previous: ResolvedConflict | undefined, options: Claim[]) {
  if (!previous?.decision) return null;
  const decision = JSON.parse(previous.decision) as ReviewDecision & { carriedOver?: boolean };
  if (previous.status === "approved") {
    const before = (JSON.parse(previous.payload) as ConflictPayload).options.find(x => x.id === decision.selectedClaimId);
    const now = before && options.find(x => baseOf(x) === baseOf(before));
    if (!now) return null;
    decision.selectedClaimId = now.id;
  }
  return { status: previous.status, decision: JSON.stringify({ ...decision, carriedOver: true }), resolvedAt: previous.resolved_at };
}

async function analyze(projectId: string) {
  const evidence = queryAll<Evidence>(`SELECT e.id,e.content,e.confidence,d.company,d.year FROM evidence e JOIN documents d ON d.id=e.document_id WHERE e.project_id=? AND e.is_noise=0`, projectId);
  const companies = queryAll<{ company: string }>("SELECT DISTINCT company FROM documents WHERE project_id=?", projectId).map(x => x.company).sort((a, b) => a.localeCompare(b));
  // Evidence per theme is taken company by company, so one company with many matching passages cannot crowd out the rest.
  const ranked: Record<string, Map<string, Evidence[]>> = {}, selected: Record<string, Evidence[]> = {};
  for (const [category, keywords] of Object.entries(categories)) {
    ranked[category] = rankByCompany(evidence, keywords);
    selected[category] = roundRobin(ranked[category]);
  }
  const gaps = themeGaps(ranked, companies);
  updateRun(projectId, run => Object.assign(run, { gaps }));
  if (gaps.length) addEvent(projectId, "analyze", "warning", gapLines(gaps).join(" "));

  const llm = resolveLlm();
  const failures: string[] = [];
  const counts: CitationCounts = { droppedInsights: 0, removedCitations: 0 };
  if (llm) {
    for (const model of [llm.model, ...llm.fallbackModels]) {
      try {
        addEvent(projectId, "analyze", "progress", `Trying ${llm.provider === "gemini" ? "Gemini" : "OpenAI"} model ${model} with curated evidence only.`);
        await llmAnalyze(projectId, selected, llm, model, counts);
        updateRun(projectId, run => Object.assign(run, { analyst: "llm", ...counts }));
        setAnalyst(projectId, `${llm.provider === "gemini" ? "Gemini" : "OpenAI"} (${model})${failures.length ? ` after ${failures.join(", ")}` : ""}`);
        addEvent(projectId, "analyze", "success", `${model} returned usable insights; evidence IDs and citations passed validation.`);
        return;
      } catch (error) {
        failures.push(`${model} ${describeFailure(error)}`);
        addEvent(projectId, "analyze", "warning", `${model} ${describeFailure(error)}; moving to the next configured analyst.`);
        console.error(`LLM analysis failed (${llm.provider}, ${model})`, error);
      }
    }
    console.error("No LLM model succeeded; using deterministic analyst");
  }
  deterministicAnalyze(projectId, ranked, selected);
  addEvent(projectId, "analyze", "progress", `Using the offline extractive analyst${llm ? " after external models were unavailable" : " because no LLM is configured"}.`);
  // Keep the counts if a model answered but nothing it returned was usable.
  updateRun(projectId, run => Object.assign(run, { analyst: "offline" }, counts.droppedInsights || counts.removedCitations ? counts : {}));
  setAnalyst(projectId, `Offline analyst (${llm ? `LLM unavailable: ${failures.join(", ")}` : "no LLM configured"})`);
}

function setAnalyst(projectId: string, analyst: string | null) {
  execute("UPDATE projects SET analyst=? WHERE id=?", analyst, projectId);
}

function describeFailure(error: unknown): string {
  if (error instanceof OpenAI.APIConnectionTimeoutError) return "timed out";
  if (error instanceof OpenAI.APIError && error.status) return `returned ${error.status}`;
  return "failed";
}

/** Companies quoted per offline insight. */
const OFFLINE_COMPANIES_PER_INSIGHT = 4;
const PAGE_MARKER = /--\s*\d+\s+of\s+\d+\s*--/g;

/** The first sentence of a company's passages that is about the theme and reads as prose, not as a table. */
function themeSentence(rows: Evidence[], keywords: string[]): { row: Evidence; sentence: string } | null {
  for (const row of rows) {
    const sentence = row.content.replace(PAGE_MARKER, " ").replace(/\s+/g, " ").split(/(?<=[.!?])\s/)
      .find(s => !isTabular(s) && keywords.some(key => s.toLowerCase().includes(key)));
    if (sentence) return { row, sentence: sentence.trim() };
  }
  return null;
}

/**
 * The offline analyst: one quoted sentence per company (up to four), so a finding compares companies rather than
 * repeating the one with most text. Falls back to the first sentence of the top passages when none qualifies.
 */
function deterministicAnalyze(projectId: string, ranked: Record<string, Map<string, Evidence[]>>, selected: Record<string, Evidence[]>) {
  const now = new Date().toISOString();
  for (const [category, rows] of Object.entries(selected)) {
    if (!rows.length) continue;
    const quotes = [...ranked[category]!.values()].slice(0, OFFLINE_COMPANIES_PER_INSIGHT)
      .map(companyRows => themeSentence(companyRows, categories[category]!)).filter((x): x is { row: Evidence; sentence: string } => Boolean(x));
    const used = quotes.length ? quotes : rows.slice(0, 3).map(row => ({ row, sentence: row.content.split(/(?<=[.!?])\s/)[0]! }));
    const companies = [...new Set(used.map(x => x.row.company))];
    execute(`INSERT INTO insights (id,project_id,category,title,body,confidence,evidence_ids,created_at) VALUES (?,?,?,?,?,?,?,?)`,
      crypto.randomUUID(), projectId, category, `${category} signal across ${companies.join(", ")}`, used.map(x => x.sentence).join(" ").slice(0, 1200),
      Math.min(0.9, 0.58 + rows.length * 0.04), JSON.stringify(used.map(x => x.row.id)), now);
  }
}

async function llmAnalyze(projectId: string, selected: Record<string, Evidence[]>, llm: LlmConfig, model: string, counts: CitationCounts) {
  // No SDK retries: a busy or slow model is replaced by the next one instead, which keeps a run within minutes.
  const client = new OpenAI({ apiKey: llm.apiKey, baseURL: llm.baseURL, timeout: llm.timeoutMs, maxRetries: 0 });
  const pack = Object.entries(selected).flatMap(([category, rows]) => rows.map(row => `[${row.id}] ${category} | ${row.company} ${row.year}: ${row.content}`)).join("\n").slice(0, 60000);
  const completion = await client.chat.completions.create({
    model,
    response_format: { type: "json_object" },
    messages: [
      { role: "system", content: `You are an automotive market research analyst. Return JSON with an insights array. Each insight must contain category, title, body, confidence (0-1), and evidence_ids. category must be exactly one of: ${THEMES.map(t => t.name).join(", ")}. Use only supplied evidence, cite at least one exact evidence id, distinguish facts from inference, and avoid investment advice.` },
      { role: "user", content: `Produce 5-8 comparative insights that compare companies with each other, covering as many of the categories as the evidence supports. Evidence:\n${pack}` },
    ],
  });
  const parsed = parseJsonReply<{ insights?: Array<{ category: string; title: string; body: string; confidence: number; evidence_ids: string[] }> }>(completion.choices[0]?.message?.content);
  const validEvidence = new Set(Object.values(selected).flat().map(x => x.id));
  const now = new Date().toISOString();
  const checked = (parsed.insights || []).map(insight => {
    const cited = insight.evidence_ids || [], valid = cited.filter(id => validEvidence.has(id));
    counts.removedCitations += cited.length - valid.length;
    if (!valid.length) counts.droppedInsights++;
    return { ...insight, evidence_ids: valid };
  });
  const usable = checked.filter(insight => insight.evidence_ids.length && insight.category && insight.title && insight.body);
  if (!usable.length) throw new Error("The model returned no insight with valid evidence.");
  transaction(() => {
    for (const insight of usable) {
      execute(`INSERT INTO insights (id,project_id,category,title,body,confidence,evidence_ids,created_at) VALUES (?,?,?,?,?,?,?,?)`,
        crypto.randomUUID(), projectId, insight.category.slice(0, 80), insight.title.slice(0, 180), insight.body.slice(0, 1800), Math.max(0, Math.min(1, Number(insight.confidence) || 0)), JSON.stringify(insight.evidence_ids), now);
    }
  });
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
  // A theme with no evidence at all is a gap in the deliverable, so a person accepts it before delivery.
  const stored = queryOne<{ run_metrics: string | null }>("SELECT run_metrics FROM projects WHERE id=?", projectId)?.run_metrics;
  const empty = ((stored ? JSON.parse(stored) as RunRecord : { stages: {} }).gaps || []).filter(g => g.empty).map(g => g.theme);
  if (empty.length) {
    execute(`INSERT INTO work_items (id,project_id,type,title,description,priority,status,payload,created_at) VALUES (?,?,?,?,?,?,?,?,?)`,
      crypto.randomUUID(), projectId, "coverage", `No evidence found for: ${empty.join(", ")}`, "No source passage supports these research themes. Approve to deliver the report with this limitation, or add sources and rerun.", "medium", "open", JSON.stringify({ emptyThemes: empty }), new Date().toISOString());
  }
}

export async function resolveWorkItem(projectId: string, itemId: string, decision: ReviewDecision) {
  const item = queryOne<{ id: string; type: string; payload: string }>("SELECT id,type,payload FROM work_items WHERE id=? AND project_id=? AND status='open'", itemId, projectId);
  if (!item) throw new Error("Open review item not found.");
  const recorded: typeof decision = { ...decision };
  if (item.type === "metric_conflict" && decision.action === "approve") {
    const options = (JSON.parse(item.payload) as { options?: Claim[] }).options || [];
    if (!options.some(option => option.id === decision.selectedClaimId)) throw new Error("Select one of the conflicting values before approving.");
  } else delete recorded.selectedClaimId;
  execute("UPDATE work_items SET status=?,decision=?,resolved_at=? WHERE id=?", decision.action === "approve" ? "approved" : "rejected", JSON.stringify(recorded), new Date().toISOString(), itemId);
  addEvent(projectId, "structure", "human", `Reviewer ${decision.action === "approve" ? "approved" : "rejected"} one work item${decision.note ? " with a recorded rationale" : ""}.`);
  await finalizeIfReviewed(projectId);
}

const openCount = (projectId: string) => queryOne<{ n: number }>("SELECT COUNT(*) n FROM work_items WHERE project_id=? AND status='open'", projectId)?.n || 0;

/**
 * Delivers the report once the last open item of a paused run is resolved. A project that is not waiting for review
 * (never run, or already delivered) is left alone, so a monitor's review item cannot produce a report on its own.
 */
async function finalizeIfReviewed(projectId: string): Promise<number> {
  const remaining = openCount(projectId);
  const status = queryOne<{ status: string }>("SELECT status FROM projects WHERE id=?", projectId)?.status;
  if (remaining === 0 && status === "review") await finalizeProject(projectId);
  return remaining;
}

/**
 * Approves every open checkpoint that needs no choice, in one transaction, and records it as a batch decision.
 * Conflicting figures stay open: approving one means choosing a value, which a batch cannot do on the reviewer's behalf.
 * Batch decisions carry no duration, so they count as untimed rather than as zero review time.
 */
export async function approveAllWorkItems(projectId: string, note = "Approved all open items from the review queue"): Promise<{ approved: number; remaining: number }> {
  const items = queryAll<{ id: string }>("SELECT id FROM work_items WHERE project_id=? AND status='open' AND type<>'metric_conflict'", projectId);
  if (!items.length) throw new Error("There are no open review items that can be approved in bulk.");
  const resolvedAt = new Date().toISOString(), decision = JSON.stringify({ action: "approve", note, batch: true });
  transaction(() => {
    for (const item of items) execute("UPDATE work_items SET status='approved',decision=?,resolved_at=? WHERE id=?", decision, resolvedAt, item.id);
  });
  addEvent(projectId, "structure", "human", `Reviewer approved ${items.length} open work item${items.length === 1 ? "" : "s"} in one batch.`);
  return { approved: items.length, remaining: await finalizeIfReviewed(projectId) };
}

export async function finalizeProject(projectId: string) {
  const { buildReport } = await import("./report");
  touchProject(projectId, { status: "running", stage: "deliver", progress: 94 });
  const save = () => { execute("INSERT INTO reports (project_id,content,created_at) VALUES (?,?,?) ON CONFLICT(project_id) DO UPDATE SET content=excluded.content,created_at=excluded.created_at", projectId, buildReport(projectId), new Date().toISOString()); };
  await timed(projectId, "deliver", save);
  save(); // Rebuilt so the metrics appendix includes the delivery stage itself.
  touchProject(projectId, { status: "complete", stage: "deliver", progress: 100 });
}

/** Saves the manual baseline and, if a report exists, rebuilds it so the appendix matches. */
export async function setBaseline(projectId: string, minutes: number | null) {
  execute("UPDATE projects SET baseline_minutes=? WHERE id=?", minutes, projectId);
  if (!queryOne("SELECT project_id FROM reports WHERE project_id=?", projectId)) return;
  const { buildReport } = await import("./report");
  execute("UPDATE reports SET content=? WHERE project_id=?", buildReport(projectId), projectId);
}
