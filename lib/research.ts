import crypto from "node:crypto";
import dns from "node:dns/promises";
import net from "node:net";
import { load } from "cheerio";
import { execute, getProject, queryAll, queryOne, transaction } from "./db";
import { OTHER_THEME, THEMES, themeFor } from "./themes";
import type { RunRecord } from "./types";

export type SourceRecord = { id: string; project_id: string; kind: string; title: string; uri: string | null; company: string | null; status: string; classification: string; license: string | null; created_at: string; updated_at: string; version?: number; version_created_at?: string };
export type SurveyRecord = { id: string; project_id: string; title: string; description: string; status: string; token: string | null; created_at: string; updated_at: string; questions?: SurveyQuestion[]; response_count?: number };
export type SurveyQuestion = { id: string; survey_id: string; position: number; type: string; label: string; required: number; options: string[] };

const now = () => new Date().toISOString();
const hash = (text: string) => crypto.createHash("sha256").update(text).digest("hex");
const parse = <T>(value: string | null, fallback: T): T => value ? JSON.parse(value) as T : fallback;

export function audit(projectId: string | null, action: string, objectType: string, objectId?: string | null, reason?: string | null, data: Record<string, unknown> = {}) {
  execute("INSERT INTO audit_events (id,project_id,actor,action,object_type,object_id,reason,data,created_at) VALUES (?,?,?,?,?,?,?,?,?)", crypto.randomUUID(), projectId, "Research analyst", action, objectType, objectId ?? null, reason ?? null, JSON.stringify(data), now());
}

export function listSources(projectId: string): SourceRecord[] {
  return queryAll<SourceRecord>(`SELECT s.*,v.version,v.created_at version_created_at FROM sources s LEFT JOIN source_versions v ON v.source_id=s.id AND v.version=(SELECT MAX(version) FROM source_versions WHERE source_id=s.id) WHERE s.project_id=? ORDER BY s.updated_at DESC`, projectId).map(row => ({ ...row }));
}

export function ensureDocumentSources(projectId: string) {
  const docs = queryAll<{ id: string; company: string; year: number; filename: string; raw_text: string; created_at: string }>("SELECT id,company,year,filename,raw_text,created_at FROM documents WHERE project_id=?", projectId);
  for (const doc of docs) {
    if (queryOne("SELECT id FROM sources WHERE id=?", doc.id)) continue;
    transaction(() => {
      execute("INSERT INTO sources (id,project_id,kind,title,company,status,classification,created_at,updated_at) VALUES (?,?,?,?,?,'approved','public',?,?)", doc.id, projectId, "pdf", doc.filename, doc.company, doc.created_at, doc.created_at);
      execute("INSERT INTO source_versions (id,source_id,version,checksum,content,metadata,created_at) VALUES (?,?,?,?,?,?,?)", crypto.randomUUID(), doc.id, 1, hash(doc.raw_text), doc.raw_text, JSON.stringify({ company: doc.company, year: doc.year, filename: doc.filename }), doc.created_at);
    });
  }
}

function blockedAddress(address: string) {
  if (net.isIPv4(address)) {
    const parts = address.split(".").map(Number);
    return parts[0] === 10 || parts[0] === 127 || parts[0] === 0 || (parts[0] === 169 && parts[1] === 254) || (parts[0] === 172 && parts[1] >= 16 && parts[1] <= 31) || (parts[0] === 192 && parts[1] === 168);
  }
  const lower = address.toLowerCase();
  return lower === "::1" || lower === "::" || lower.startsWith("fc") || lower.startsWith("fd") || lower.startsWith("fe80:");
}

async function validatePublicUrl(raw: string) {
  const url = new URL(raw);
  if (!['http:', 'https:'].includes(url.protocol)) throw new Error("Only public HTTP and HTTPS URLs are supported.");
  if (url.username || url.password) throw new Error("URLs containing credentials are not supported.");
  const addresses = await dns.lookup(url.hostname, { all: true });
  if (!addresses.length || addresses.some(x => blockedAddress(x.address))) throw new Error("Private, loopback and link-local URLs are blocked.");
  return url;
}

async function fetchPublic(raw: string, redirects = 0): Promise<{ url: string; content: string; title: string }> {
  if (redirects > 3) throw new Error("The URL redirected too many times.");
  const url = await validatePublicUrl(raw);
  const response = await fetch(url, { redirect: "manual", signal: AbortSignal.timeout(15_000), headers: { "user-agent": "MarketResearchWorkspace/1.0" } });
  if ([301,302,303,307,308].includes(response.status)) {
    const location = response.headers.get("location"); if (!location) throw new Error("The source returned an invalid redirect.");
    return fetchPublic(new URL(location, url).toString(), redirects + 1);
  }
  if (!response.ok) throw new Error(`The source returned HTTP ${response.status}.`);
  const type = response.headers.get("content-type") || "";
  if (!type.includes("text/html") && !type.includes("text/plain")) throw new Error("Only HTML and plain-text URLs are supported in this version.");
  const declared = Number(response.headers.get("content-length") || 0);
  if (declared > 5_000_000) throw new Error("The page is larger than the 5 MB ingestion limit.");
  const html = await response.text();
  if (html.length > 5_000_000) throw new Error("The page is larger than the 5 MB ingestion limit.");
  if (type.includes("text/plain")) return { url: url.toString(), content: html.trim(), title: url.hostname };
  const $ = load(html); $("script,style,noscript,nav,footer,header,form").remove();
  const title = $("title").first().text().trim() || $("h1").first().text().trim() || url.hostname;
  const content = $("main,article").first().text().replace(/\s+/g, " ").trim() || $("body").text().replace(/\s+/g, " ").trim();
  if (content.length < 100) throw new Error("The page did not expose enough readable text. JavaScript-only pages are not supported.");
  return { url: url.toString(), content, title };
}

export async function ingestUrl(projectId: string, raw: string, classification = "public") {
  const fetched = await fetchPublic(raw); const timestamp = now(); const id = crypto.randomUUID();
  transaction(() => {
    execute("INSERT INTO sources (id,project_id,kind,title,uri,status,classification,created_at,updated_at) VALUES (?,?,?,?,?,'pending',?,?,?)", id, projectId, "url", fetched.title, fetched.url, classification, timestamp, timestamp);
    execute("INSERT INTO source_versions (id,source_id,version,checksum,content,metadata,created_at) VALUES (?,?,?,?,?,?,?)", crypto.randomUUID(), id, 1, hash(fetched.content), fetched.content, JSON.stringify({ url: fetched.url }), timestamp);
  });
  audit(projectId, "source.ingested", "source", id, "Public URL added", { url: fetched.url });
  enqueueEvidenceHealth(projectId, "Source URL ingested");
  return queryOne<SourceRecord>("SELECT * FROM sources WHERE id=?", id)!;
}

export function ingestFileSource(projectId: string, input: { title: string; kind: "csv" | "xlsx" | "text"; content: string; classification?: string; metadata?: Record<string, unknown> }) {
  if (!input.content.trim()) throw new Error("The uploaded file did not contain readable data.");
  const timestamp = now(), id = crypto.randomUUID();
  transaction(() => {
    execute("INSERT INTO sources (id,project_id,kind,title,status,classification,created_at,updated_at) VALUES (?,?,?,?,'pending',?,?,?)", id, projectId, input.kind, input.title, input.classification || "internal", timestamp, timestamp);
    execute("INSERT INTO source_versions (id,source_id,version,checksum,content,metadata,created_at) VALUES (?,?,?,?,?,?,?)", crypto.randomUUID(), id, 1, hash(input.content), input.content, JSON.stringify(input.metadata || {}), timestamp);
  });
  audit(projectId, "source.ingested", "source", id, "Research file uploaded", { filename: input.title, kind: input.kind });
  enqueueEvidenceHealth(projectId, "Research file ingested");
  return queryOne<SourceRecord>("SELECT * FROM sources WHERE id=?", id)!;
}

export function approveSource(projectId: string, sourceId: string) {
  execute("UPDATE sources SET status='approved',updated_at=? WHERE id=? AND project_id=?", now(), sourceId, projectId);
  audit(projectId, "source.approved", "source", sourceId);
  enqueueEvidenceHealth(projectId, "Source approved");
}

export async function refreshSource(sourceId: string) {
  const source = queryOne<SourceRecord>("SELECT * FROM sources WHERE id=?", sourceId);
  if (!source?.uri) throw new Error("Only URL sources can be refreshed.");
  const fetched = await fetchPublic(source.uri);
  const current = queryOne<{ version: number; checksum: string; content: string }>("SELECT version,checksum,content FROM source_versions WHERE source_id=? ORDER BY version DESC LIMIT 1", sourceId);
  const checksum = hash(fetched.content);
  if (current?.checksum === checksum) return { changed: false, source, version: current.version };
  const version = (current?.version || 0) + 1; const timestamp = now();
  execute("INSERT INTO source_versions (id,source_id,version,checksum,content,metadata,created_at) VALUES (?,?,?,?,?,?,?)", crypto.randomUUID(), sourceId, version, checksum, fetched.content, JSON.stringify({ url: fetched.url, previousLength: current?.content.length || 0, currentLength: fetched.content.length }), timestamp);
  execute("UPDATE sources SET status='pending',updated_at=? WHERE id=?", timestamp, sourceId);
  execute("INSERT INTO work_items (id,project_id,type,title,description,priority,status,payload,created_at) VALUES (?,?,?,?,?,'medium','open',?,?)", crypto.randomUUID(), source.project_id, "source_update", `${source.title} changed`, `A new version of this source was detected. Review the change before refreshing dependent research.`, JSON.stringify({ sourceId, previousVersion: current?.version, version }), timestamp);
  audit(source.project_id, "source.changed", "source", sourceId, "Scheduled refresh detected new content", { version });
  enqueueEvidenceHealth(source.project_id, "Source version changed");
  return { changed: true, source, version };
}

export function listSurveys(projectId: string): SurveyRecord[] {
  return queryAll<Omit<SurveyRecord,"questions"> & { response_count: number }>(`SELECT s.*,COUNT(r.id) response_count FROM surveys s LEFT JOIN survey_responses r ON r.survey_id=s.id WHERE s.project_id=? GROUP BY s.id ORDER BY s.updated_at DESC`, projectId).map(row => ({ ...row }));
}

export function getSurvey(idOrToken: string): SurveyRecord | null {
  const survey = queryOne<SurveyRecord>("SELECT * FROM surveys WHERE id=? OR token=?", idOrToken, idOrToken); if (!survey) return null;
  const rows = queryAll<Omit<SurveyQuestion,"options"> & { options: string }>("SELECT * FROM survey_questions WHERE survey_id=? ORDER BY position", survey.id);
  return { ...survey, questions: rows.map(x => ({ ...x, options: parse<string[]>(x.options, []) })), response_count: Number(queryOne<{ n: number }>("SELECT COUNT(*) n FROM survey_responses WHERE survey_id=?", survey.id)?.n || 0) };
}

export function createSurvey(projectId: string, input: { title: string; description?: string; questions: Array<{ type: string; label: string; required?: boolean; options?: string[] }> }) {
  const id = crypto.randomUUID(), timestamp = now();
  transaction(() => {
    execute("INSERT INTO surveys (id,project_id,title,description,status,created_at,updated_at) VALUES (?,?,?,?,?,?,?)", id, projectId, input.title, input.description || "", "draft", timestamp, timestamp);
    input.questions.forEach((q, index) => execute("INSERT INTO survey_questions (id,survey_id,position,type,label,required,options) VALUES (?,?,?,?,?,?,?)", crypto.randomUUID(), id, index, q.type, q.label, q.required ? 1 : 0, JSON.stringify(q.options || [])));
  });
  audit(projectId, "survey.created", "survey", id); return getSurvey(id)!;
}

export function publishSurvey(projectId: string, surveyId: string) {
  const token = crypto.randomBytes(24).toString("base64url"); execute("UPDATE surveys SET status='published',token=?,updated_at=? WHERE id=? AND project_id=?", token, now(), surveyId, projectId); audit(projectId, "survey.published", "survey", surveyId); return token;
}

export function submitSurvey(token: string, answers: Record<string,string|string[]|number>) {
  const survey = getSurvey(token); if (!survey || survey.status !== "published") throw new Error("Survey not found or not accepting responses.");
  for (const q of survey.questions || []) if (q.required && (answers[q.id] === undefined || answers[q.id] === "")) throw new Error(`Required response missing: ${q.label}`);
  const id = crypto.randomUUID(); execute("INSERT INTO survey_responses (id,survey_id,answers,source,submitted_at) VALUES (?,?,?,'public',?)", id, survey.id, JSON.stringify(answers), now()); return id;
}

export function importSurveyResponses(surveyId: string, rows: Array<Record<string,unknown>>) {
  const survey=getSurvey(surveyId); if(!survey) throw new Error("Survey not found."); let imported=0;
  transaction(()=>{for(const row of rows){const answers:Record<string,unknown>={};for(const q of survey.questions||[]){const value=row[q.label]??row[q.id];if(value===undefined||value===null||value==="")continue;answers[q.id]=q.type==="multiple"&&!Array.isArray(value)?String(value).split(/[;,|]/).map(x=>x.trim()).filter(Boolean):value;}if(Object.keys(answers).length){execute("INSERT INTO survey_responses (id,survey_id,answers,source,submitted_at) VALUES (?,?,?,'import',?)",crypto.randomUUID(),surveyId,JSON.stringify(answers),now());imported++;}}});
  audit(survey.project_id,"survey.responses_imported","survey",surveyId,`${imported} responses imported`); return imported;
}

export function surveyDemand(surveyId: string) {
  const survey = getSurvey(surveyId); if (!survey) return [];
  const responses = queryAll<{ answers: string }>("SELECT answers FROM survey_responses WHERE survey_id=?", surveyId).map(x => parse<Record<string,unknown>>(x.answers, {}));
  return (survey.questions || []).filter(q => ["single","multiple"].includes(q.type)).map(q => ({ question: q.label, total: responses.length, options: q.options.map(option => ({ option, count: responses.filter(a => Array.isArray(a[q.id]) ? (a[q.id] as string[]).includes(option) : a[q.id] === option).length })) }));
}

/**
 * Demand per research theme, 0-100: in the project's most recent survey that has responses, the highest share of
 * respondents choosing an option that names the theme. Themes no option names get 0.
 */
function themeDemand(projectId: string): Map<string, number> {
  const demand = new Map<string, number>();
  const survey = listSurveys(projectId).find(s => (s.response_count || 0) > 0);
  if (!survey) return demand;
  for (const question of surveyDemand(survey.id)) for (const { option, count } of question.options) {
    const theme = themeFor(option);
    if (theme === OTHER_THEME || !question.total) continue;
    demand.set(theme, Math.max(demand.get(theme) ?? 0, Math.round((count / question.total) * 1000) / 10));
  }
  return demand;
}

/**
 * Drafts the research plan from what the project actually holds: one topic per research theme, demand from survey
 * responses, and readiness from the last run's evidence coverage (the share of companies with passages on the theme).
 * Every theme that is not fully covered gets a collection task naming the companies still missing.
 */
export function generatePlan(projectId: string) {
  const timestamp = now();
  const project = queryOne<{ objective: string; run_metrics: string | null }>("SELECT objective,run_metrics FROM projects WHERE id=?", projectId);
  const companies = queryAll<{ company: string }>("SELECT DISTINCT company FROM documents WHERE project_id=?", projectId).map(x => x.company).sort((a, b) => a.localeCompare(b));
  // Coverage is known only once a run's analysis recorded it. A run that predates coverage recording, is still in
  // progress or failed early has no gap list, and must not read as "fully covered".
  const recordedGaps = parse<RunRecord>(project?.run_metrics ?? null, { stages: {} }).gaps;
  const analysed = recordedGaps !== undefined, gaps = recordedGaps ?? [];
  const demand = themeDemand(projectId);
  transaction(() => {
    execute("DELETE FROM collection_tasks WHERE project_id=?", projectId);
    execute("DELETE FROM research_topics WHERE project_id=?", projectId);
    THEMES.forEach((theme, index) => {
      const missing = analysed ? gaps.find(g => g.theme === theme.name)?.missing ?? [] : companies;
      const readiness = analysed && companies.length ? Math.round(((companies.length - missing.length) / companies.length) * 100) : 0;
      const status = readiness === 100 ? "available" : readiness > 0 ? "limited" : "missing";
      const topicId = crypto.randomUUID(), requirementId = crypto.randomUUID();
      execute("INSERT INTO research_topics (id,project_id,name,demand,readiness,status,recommendation,created_at) VALUES (?,?,?,?,?,'draft',?,?)", topicId, projectId, theme.name, demand.get(theme.name) ?? 0, readiness,
        readiness === 100 ? "Analyse" : readiness >= 50 ? "Analyse with qualifications" : "Collect additional evidence", timestamp);
      execute("INSERT INTO research_requirements (id,topic_id,code,label,description,essential,status) VALUES (?,?,?,?,?,1,?)", requirementId, topicId, `R${index + 1}`, "Evidence from every company",
        `Required to answer: ${project?.objective || theme.name}`, status);
      if (readiness < 100) execute("INSERT INTO collection_tasks (id,project_id,requirement_id,title,deliverable,acceptance_test,priority) VALUES (?,?,?,?,?,?,?)", crypto.randomUUID(), projectId, requirementId,
        `Collect ${theme.name} evidence${missing.length ? ` for ${missing.join(", ")}` : ""}`, "Validated evidence record with provenance", "Research lead confirms relevance, comparability and source quality", readiness === 0 ? "high" : "medium");
    });
  });
  audit(projectId, "plan.generated", "project", projectId, "Research plan drafted from current evidence and survey demand");
}

export function createMonitor(projectId: string, sourceId: string, cadenceMinutes: number) {
  const id = crypto.randomUUID(), timestamp = now(), next = new Date(Date.now()+cadenceMinutes*60_000).toISOString();
  execute("INSERT INTO monitors (id,project_id,source_id,cadence_minutes,next_run_at,created_at) VALUES (?,?,?,?,?,?)", id, projectId, sourceId, cadenceMinutes, next, timestamp); audit(projectId,"monitor.created","monitor",id); return id;
}

export function enqueue(type: string, projectId: string | null, payload: Record<string,unknown> = {}, availableAt = now()) {
  const id = crypto.randomUUID(); execute("INSERT INTO jobs (id,project_id,type,payload,status,available_at,created_at) VALUES (?,?,?,?,'queued',?,?)", id, projectId, type, JSON.stringify(payload), availableAt, now()); return id;
}

/** Coalesces frequent ingestion/approval events into one pending health assessment. */
export function enqueueEvidenceHealth(projectId: string, reason: string) {
  const pending = queryOne<{ id: string }>("SELECT id FROM jobs WHERE project_id=? AND type='evidence_health' AND status IN ('queued','running') LIMIT 1", projectId);
  return pending?.id || enqueue("evidence_health", projectId, { reason });
}

/** Thrown when publication is not allowed yet; the API answers 409. */
export class PublicationBlockedError extends Error {}

/**
 * The text Report Studio should show: the analyst's saved draft, unless the pipeline regenerated the report after it
 * was saved. Then the new report wins and `outdatedDraft` says the draft was set aside.
 */
export function currentDraft(projectId: string): { content: string; outdatedDraft: boolean } | null {
  const draft = queryOne<{ content: string; updated_at: string }>("SELECT content,updated_at FROM report_drafts WHERE project_id=?", projectId);
  const report = queryOne<{ content: string; created_at: string }>("SELECT content,created_at FROM reports WHERE project_id=?", projectId);
  if (draft && (!report || draft.updated_at >= report.created_at)) return { content: draft.content, outdatedDraft: false };
  return report ? { content: report.content, outdatedDraft: Boolean(draft) } : null;
}

export function saveDraft(projectId: string, content: string): void {
  execute("INSERT INTO report_drafts (project_id,content,updated_at) VALUES (?,?,?) ON CONFLICT(project_id) DO UPDATE SET content=excluded.content,updated_at=excluded.updated_at", projectId, content, now());
  audit(projectId, "report.draft_saved", "report", projectId);
}

/** Stores an immutable snapshot and returns its version. Only a delivered, fully reviewed, up-to-date report can be published. */
export function publishSnapshot(projectId: string, content: string): number {
  const project = getProject(projectId);
  if (!project || project.status !== "complete" || project.stats.openReviews > 0) throw new PublicationBlockedError("Run the pipeline and resolve every review item before publishing.");
  if (project.stale) throw new PublicationBlockedError("Sources were added after the last pipeline run, so they are not in this report yet. Rerun the pipeline before publishing.");
  const version = Number(queryOne<{ n: number }>("SELECT COALESCE(MAX(version),0)+1 n FROM publication_snapshots WHERE project_id=?", projectId)?.n || 1);
  execute("INSERT INTO publication_snapshots (id,project_id,version,content,created_at) VALUES (?,?,?,?,?)", crypto.randomUUID(), projectId, version, content, now());
  audit(projectId, "report.published", "publication", null, `Snapshot v${version}`);
  return version;
}
