import crypto from "node:crypto";
import { execute, queryAll, queryOne, transaction } from "./db";
import { audit, ensureDocumentSources } from "./research";
import { THEMES } from "./themes";
import type { RunRecord } from "./types";

export const DECISIONS_MODEL = "gpt-6-luna";

type SourceInput = {
  id: string; title: string; kind: string; uri: string | null; company: string | null;
  status: string; classification: string; created_at: string; updated_at: string;
  version_created_at: string | null; content: string; metadata: string;
};

export type SourceHealth = {
  source_id: string; title: string; kind: string; status: string; company: string | null;
  overall_score: number; quality_score: number; relevance_score: number;
  completeness_score: number; freshness_score: number; confidence: number;
  method: "decisions" | "deterministic"; model: string | null; reasons: string[]; assessed_at: string;
};

export type KnowledgeGap = {
  id: string; topic: string; dimension: string; severity: "high" | "medium" | "low";
  description: string; missing_entities: string[]; first_seen_at: string; last_seen_at: string;
};

export type EvidenceHealth = {
  run: null | {
    id: string; overall_score: number; quality_score: number; relevance_score: number;
    completeness_score: number; freshness_score: number; coverage_score: number;
    source_count: number; gap_count: number; method: string; summary: Record<string, unknown>; created_at: string;
  };
  sources: SourceHealth[];
  gaps: KnowledgeGap[];
  trend: Array<{ overall_score: number; gap_count: number; created_at: string }>;
};

type DecisionScore = { type: "score"; name: string; score: number; confidence?: number; probabilities?: Array<{ value: number; label: string; probability: number }> };
type DecisionAnswer = DecisionScore | { type: "refusal"; name: string };
type SemanticScores = { quality: number; relevance: number; completeness: number; confidence: number; answers: DecisionAnswer[] };

const clamp = (n: number) => Math.max(0, Math.min(100, Math.round(n)));
const average = (values: number[]) => values.length ? values.reduce((sum, n) => sum + n, 0) / values.length : 0;
const parse = <T>(value: string | null | undefined, fallback: T): T => { try { return value ? JSON.parse(value) as T : fallback; } catch { return fallback; } };
const keyOf = (...parts: string[]) => crypto.createHash("sha256").update(parts.join("|")).digest("hex");

const LEVELS = {
  quality: [
    { label: "Unreliable", description: "Anonymous, promotional, contradictory, or unsupported content." },
    { label: "Weak", description: "Some usable statements but limited authority, sourcing, or methodological clarity." },
    { label: "Adequate", description: "Credible enough for contextual research with normal verification." },
    { label: "Strong", description: "Authoritative, well-supported evidence with clear provenance or methodology." },
    { label: "Primary", description: "Audited filing, official company report, regulator data, or equivalent primary evidence." },
  ],
  relevance: [
    { label: "Unrelated", description: "Does not help answer the research objective." },
    { label: "Peripheral", description: "Only indirectly related or too generic for the objective." },
    { label: "Useful", description: "Supports at least one research theme or comparison." },
    { label: "Direct", description: "Directly supports several requested analyses or named entities." },
    { label: "Core", description: "Central evidence for the objective and cross-company market analysis." },
  ],
  completeness: [
    { label: "Unusable", description: "Empty, corrupted, or missing the context needed to interpret it." },
    { label: "Fragmentary", description: "Material sections, definitions, dates, or entities are absent." },
    { label: "Partial", description: "Usable but important context or comparable measures are missing." },
    { label: "Substantial", description: "Most material context, entities, periods, and measures are present." },
    { label: "Complete", description: "Sufficiently complete for the stated research use, including context and definitions." },
  ],
};

function fallbackSemantic(source: SourceInput, objective: string): SemanticScores {
  const text = source.content.toLowerCase();
  const metadata = parse<Record<string, unknown>>(source.metadata, {});
  const themeHits = THEMES.filter(theme => theme.keywords.some(keyword => text.includes(keyword))).length;
  const objectiveWords = objective.toLowerCase().split(/\W+/).filter(word => word.length > 4);
  const objectiveHits = objectiveWords.filter(word => text.includes(word)).length;
  const quality = clamp(35 + (source.kind === "pdf" ? 35 : source.uri ? 20 : 12) + (source.company ? 10 : 0) + (Object.keys(metadata).length ? 8 : 0));
  const relevance = clamp(20 + themeHits * 10 + Math.min(20, objectiveHits * 4));
  const completeness = clamp(15 + Math.min(55, Math.log10(Math.max(10, source.content.length)) * 14) + (Object.keys(metadata).length ? 12 : 0));
  return { quality, relevance, completeness, confidence: 0.45, answers: [] };
}

function scoreAnswer(answers: DecisionAnswer[], name: string): DecisionScore | null {
  const answer = answers.find(item => item.name === name);
  return answer?.type === "score" ? answer : null;
}

async function decideBatch(sources: SourceInput[], objective: string, apiKey: string, model: string, endpoint: string): Promise<Map<string, SemanticScores>> {
  const questions = sources.flatMap((source, index) => (["quality", "relevance", "completeness"] as const).map(dimension => ({
    type: "score", name: `${dimension}_${index}`,
    instructions: `Score only source ${source.id}. Evaluate ${dimension} for this automotive market-research objective: ${objective}`,
    levels: LEVELS[dimension],
  })));
  const response = await fetch(endpoint, {
    method: "POST",
    headers: { authorization: `Bearer ${apiKey}`, "content-type": "application/json" },
    signal: AbortSignal.timeout(30_000),
    body: JSON.stringify({
      model,
      input: [{ role: "user", content: [
        { type: "input_text", text: "Evaluate each source independently. Use only the supplied evidence and metadata. Do not infer missing provenance or content." },
        { type: "input_json", data: { objective, sources: sources.map(source => ({ ...source, content: source.content.slice(0, 12_000) })) } },
      ] }],
      questions,
    }),
  });
  if (!response.ok) throw new Error(`Decisions API returned HTTP ${response.status}`);
  const body = await response.json() as { answers?: DecisionAnswer[] };
  const answers = body.answers || [];
  const result = new Map<string, SemanticScores>();
  sources.forEach((source, index) => {
    const q = scoreAnswer(answers, `quality_${index}`), r = scoreAnswer(answers, `relevance_${index}`), c = scoreAnswer(answers, `completeness_${index}`);
    if (!q || !r || !c) throw new Error("Decisions API did not return every requested source score");
    result.set(source.id, {
      quality: clamp(q.score * 25), relevance: clamp(r.score * 25), completeness: clamp(c.score * 25),
      confidence: average([q.confidence ?? 0, r.confidence ?? 0, c.confidence ?? 0]),
      answers: [q, r, c],
    });
  });
  return result;
}

function freshness(source: SourceInput) {
  const metadata = parse<{ year?: number }>(source.metadata, {});
  if (metadata.year) {
    const age = new Date().getUTCFullYear() - metadata.year;
    return clamp(age <= 1 ? 100 : age === 2 ? 82 : age === 3 ? 65 : 42);
  }
  const stamp = Date.parse(source.version_created_at || source.updated_at || source.created_at);
  const days = Number.isFinite(stamp) ? (Date.now() - stamp) / 86_400_000 : 9999;
  return clamp(days <= 90 ? 100 : days <= 365 ? 85 : days <= 730 ? 65 : 40);
}

function sourceRows(projectId: string) {
  return queryAll<SourceInput>(`SELECT s.id,s.title,s.kind,s.uri,s.company,s.status,s.classification,s.created_at,s.updated_at,
    v.created_at version_created_at,v.content,v.metadata FROM sources s
    JOIN source_versions v ON v.source_id=s.id AND v.version=(SELECT MAX(version) FROM source_versions WHERE source_id=s.id)
    WHERE s.project_id=? ORDER BY s.updated_at DESC`, projectId);
}

function healthGaps(projectId: string, sources: SourceHealth[], run: RunRecord | null): Array<Omit<KnowledgeGap, "id" | "first_seen_at" | "last_seen_at">> {
  const gaps: Array<Omit<KnowledgeGap, "id" | "first_seen_at" | "last_seen_at">> = [];
  const add = (topic: string, dimension: string, severity: "high" | "medium" | "low", description: string, missing_entities: string[] = []) => gaps.push({ topic, dimension, severity, description, missing_entities });
  if (!sources.length) add("Source library", "coverage", "high", "No source evidence has been collected.");
  const pending = sources.filter(source => source.status !== "approved");
  if (pending.length) add("Source approval", "validation", pending.length === sources.length ? "high" : "medium", `${pending.length} source${pending.length === 1 ? " is" : "s are"} awaiting human approval.`, pending.map(source => source.title));
  const weak = sources.filter(source => source.overall_score < 55);
  if (weak.length) add("Source quality", "quality", weak.length * 2 >= Math.max(1, sources.length) ? "high" : "medium", `${weak.length} source${weak.length === 1 ? " falls" : "s fall"} below the 55/100 evidence threshold.`, weak.map(source => source.title));
  const uncertain = sources.filter(source => source.method === "decisions" && source.confidence < 0.55);
  if (uncertain.length) add("Model confidence", "validation", "medium", `${uncertain.length} semantic assessment${uncertain.length === 1 ? " needs" : "s need"} human verification because decision confidence is below 55%.`, uncertain.map(source => source.title));
  if (sources.length && new Set(sources.map(source => source.kind)).size < 2) add("Source diversity", "coverage", "low", "All current evidence uses one source format; add an independent source type for triangulation.");
  if (!run?.gaps) add("Theme coverage", "coverage", "high", "Coverage has not been measured yet. Run the research pipeline to map evidence to companies and themes.");
  for (const gap of run?.gaps || []) add(gap.theme, "coverage", gap.missing.length > 1 ? "high" : "medium", `Evidence is missing for ${gap.missing.join(", ")}.`, gap.missing);
  const requirements = queryAll<{ name: string; status: string }>(`SELECT t.name,r.status FROM research_requirements r JOIN research_topics t ON t.id=r.topic_id WHERE t.project_id=? AND r.essential=1 AND r.status<>'available'`, projectId);
  for (const requirement of requirements) if (!gaps.some(gap => gap.topic === requirement.name)) add(requirement.name, "completeness", requirement.status === "missing" ? "high" : "medium", `The essential research requirement is ${requirement.status}.`);
  return gaps;
}

function syncGaps(projectId: string, gaps: ReturnType<typeof healthGaps>, at: string) {
  const current = new Set(gaps.map(gap => keyOf(gap.topic, gap.dimension, ...gap.missing_entities.sort())));
  for (const row of queryAll<{ gap_key: string }>("SELECT gap_key FROM knowledge_gaps WHERE project_id=? AND status='open'", projectId)) {
    if (!current.has(row.gap_key)) execute("UPDATE knowledge_gaps SET status='resolved',resolved_at=? WHERE project_id=? AND gap_key=?", at, projectId, row.gap_key);
  }
  for (const gap of gaps) {
    const gapKey = keyOf(gap.topic, gap.dimension, ...gap.missing_entities.sort());
    const existing = queryOne<{ id: string }>("SELECT id FROM knowledge_gaps WHERE project_id=? AND gap_key=?", projectId, gapKey);
    if (existing) execute("UPDATE knowledge_gaps SET severity=?,description=?,missing_entities=?,status='open',last_seen_at=?,resolved_at=NULL WHERE id=?", gap.severity, gap.description, JSON.stringify(gap.missing_entities), at, existing.id);
    else execute("INSERT INTO knowledge_gaps (id,project_id,gap_key,topic,dimension,severity,description,missing_entities,status,first_seen_at,last_seen_at) VALUES (?,?,?,?,?,?,?,?,?,?,?)", crypto.randomUUID(), projectId, gapKey, gap.topic, gap.dimension, gap.severity, gap.description, JSON.stringify(gap.missing_entities), "open", at, at);
  }
}

export async function runEvidenceHealth(projectId: string, reason = "Evidence health assessment"): Promise<EvidenceHealth> {
  ensureDocumentSources(projectId);
  const project = queryOne<{ objective: string; run_metrics: string | null }>("SELECT objective,run_metrics FROM projects WHERE id=?", projectId);
  if (!project) throw new Error("Project not found");
  const inputs = sourceRows(projectId), apiKey = process.env.OPENAI_API_KEY?.trim(), model = process.env.OPENAI_DECISIONS_MODEL?.trim() || DECISIONS_MODEL;
  const customDecisionUrl = process.env.OPENAI_DECISIONS_BASE_URL?.trim();
  const customGeneralUrl = process.env.OPENAI_BASE_URL?.trim();
  const decisionsEnabled = Boolean(apiKey && (!customGeneralUrl || customDecisionUrl));
  const endpoint = customDecisionUrl ? `${customDecisionUrl.replace(/\/$/, "")}/decisions` : "https://api.openai.com/v1/decisions";
  let method: "decisions" | "deterministic" = decisionsEnabled ? "decisions" : "deterministic";
  let failure: string | null = apiKey && customGeneralUrl && !customDecisionUrl ? "Decisions disabled because a custom OpenAI base URL is configured without OPENAI_DECISIONS_BASE_URL" : null;
  const semantic = new Map<string, SemanticScores>();
  if (decisionsEnabled && apiKey && inputs.length) {
    try {
      for (let i = 0; i < inputs.length; i += 10) for (const [id, scores] of await decideBatch(inputs.slice(i, i + 10), project.objective, apiKey, model, endpoint)) semantic.set(id, scores);
    } catch (error) {
      method = "deterministic";
      failure = error instanceof Error ? error.message : "Decisions API failed";
    }
  }
  const assessedAt = new Date().toISOString();
  const assessments: SourceHealth[] = inputs.map(source => {
    const sem = semantic.get(source.id) || fallbackSemantic(source, project.objective);
    const fresh = freshness(source), approval = source.status === "approved" ? 100 : 35;
    const quality = clamp(sem.quality * 0.8 + approval * 0.2);
    const overall = clamp(quality * 0.3 + sem.relevance * 0.3 + sem.completeness * 0.25 + fresh * 0.15);
    const reasons = [
      `${method === "decisions" ? "Decisions API" : "Deterministic fallback"} semantic assessment`,
      source.status === "approved" ? "Human-approved source" : "Awaiting human approval",
      `${fresh}/100 freshness from reporting period or version date`,
    ];
    return { source_id: source.id, title: source.title, kind: source.kind, status: source.status, company: source.company,
      overall_score: overall, quality_score: quality, relevance_score: sem.relevance, completeness_score: sem.completeness,
      freshness_score: fresh, confidence: sem.confidence, method, model: method === "decisions" ? model : null, reasons, assessed_at: assessedAt,
      raw_answers: sem.answers } as SourceHealth & { raw_answers: DecisionAnswer[] };
  });
  const run = parse<RunRecord>(project.run_metrics, { stages: {} });
  const companies = queryAll<{ company: string }>("SELECT DISTINCT company FROM documents WHERE project_id=?", projectId).map(row => row.company);
  const missingPairs = (run.gaps || []).reduce((sum, gap) => sum + gap.missing.length, 0);
  const coverage = run.gaps === undefined ? 0 : companies.length ? clamp(100 * (1 - missingPairs / (companies.length * THEMES.length))) : 0;
  const gaps = healthGaps(projectId, assessments, project.run_metrics ? run : null);
  const scores = {
    quality: clamp(average(assessments.map(row => row.quality_score))), relevance: clamp(average(assessments.map(row => row.relevance_score))),
    completeness: clamp(average(assessments.map(row => row.completeness_score))), freshness: clamp(average(assessments.map(row => row.freshness_score))), coverage,
  };
  const overall = assessments.length ? clamp(scores.quality * 0.25 + scores.relevance * 0.2 + scores.completeness * 0.2 + scores.freshness * 0.1 + coverage * 0.25) : 0;
  const runId = crypto.randomUUID();
  const summary = { reason, decisionsModel: method === "decisions" ? model : null, fallbackReason: failure, companies: companies.length, themes: THEMES.length };
  transaction(() => {
    for (const row of assessments) execute(`INSERT INTO source_assessments (id,project_id,source_id,overall_score,quality_score,relevance_score,completeness_score,freshness_score,confidence,method,model,reasons,raw_answers,assessed_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
      crypto.randomUUID(), projectId, row.source_id, row.overall_score, row.quality_score, row.relevance_score, row.completeness_score, row.freshness_score, row.confidence, row.method, row.model, JSON.stringify(row.reasons), JSON.stringify((row as SourceHealth & { raw_answers: DecisionAnswer[] }).raw_answers), assessedAt);
    execute("INSERT INTO evidence_health_runs (id,project_id,overall_score,quality_score,relevance_score,completeness_score,freshness_score,coverage_score,source_count,gap_count,method,summary,created_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)",
      runId, projectId, overall, scores.quality, scores.relevance, scores.completeness, scores.freshness, coverage, assessments.length, gaps.length, method, JSON.stringify(summary), assessedAt);
    syncGaps(projectId, gaps, assessedAt);
  });
  audit(projectId, "evidence_health.scored", "evidence_health_run", runId, reason, { overall, gaps: gaps.length, method, model: method === "decisions" ? model : null, fallbackReason: failure });
  return getEvidenceHealth(projectId);
}

export function getEvidenceHealth(projectId: string): EvidenceHealth {
  const rawRun = queryOne<Omit<NonNullable<EvidenceHealth["run"]>, "summary"> & { summary: string }>("SELECT * FROM evidence_health_runs WHERE project_id=? ORDER BY created_at DESC LIMIT 1", projectId);
  const rows = queryAll<Omit<SourceHealth, "reasons"> & { reasons: string }>(`SELECT a.source_id,s.title,s.kind,s.status,s.company,a.overall_score,a.quality_score,a.relevance_score,a.completeness_score,a.freshness_score,a.confidence,a.method,a.model,a.reasons,a.assessed_at
    FROM source_assessments a JOIN sources s ON s.id=a.source_id WHERE a.project_id=?
    AND a.rowid=(SELECT b.rowid FROM source_assessments b WHERE b.source_id=a.source_id ORDER BY b.assessed_at DESC,b.rowid DESC LIMIT 1)
    ORDER BY a.overall_score ASC`, projectId);
  const gapRows = queryAll<Omit<KnowledgeGap, "missing_entities"> & { missing_entities: string }>("SELECT id,topic,dimension,severity,description,missing_entities,first_seen_at,last_seen_at FROM knowledge_gaps WHERE project_id=? AND status='open' ORDER BY CASE severity WHEN 'high' THEN 1 WHEN 'medium' THEN 2 ELSE 3 END,last_seen_at DESC", projectId);
  const trendRows = queryAll<{ overall_score: number; gap_count: number; created_at: string }>("SELECT overall_score,gap_count,created_at FROM evidence_health_runs WHERE project_id=? ORDER BY created_at DESC LIMIT 8", projectId);
  return {
    run: rawRun ? { ...rawRun, summary: parse(rawRun.summary, {}) } : null,
    sources: rows.map(row => ({ ...row, reasons: parse(row.reasons, []) })),
    gaps: gapRows.map(row => ({ ...row, missing_entities: parse(row.missing_entities, []) })),
    // node:sqlite returns rows with a null prototype. Rebuild each row before crossing the Server→Client boundary.
    trend: trendRows.reverse().map(row => ({ overall_score: row.overall_score, gap_count: row.gap_count, created_at: row.created_at })),
  };
}

