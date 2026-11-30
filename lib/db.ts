import { DatabaseSync } from "node:sqlite";
import fs from "node:fs";
import path from "node:path";
import { buildMetrics } from "./metrics";
import type { Document, Insight, Project, ProjectDetail, RunRecord, WorkItem } from "./types";

const configuredRoot = process.env.AXON_DATA_DIR;
const root = configuredRoot ? path.resolve(/* turbopackIgnore: true */ configuredRoot) : path.join(process.cwd(), "data");
fs.mkdirSync(path.join(root, "uploads"), { recursive: true });
const db = new DatabaseSync(path.join(root, "axon.db"));
db.exec("PRAGMA busy_timeout=10000; PRAGMA foreign_keys=ON;");
try { db.exec("PRAGMA journal_mode=WAL;"); } catch { /* another build worker may be enabling WAL */ }
db.exec(`
  CREATE TABLE IF NOT EXISTS projects (
    id TEXT PRIMARY KEY, name TEXT NOT NULL, objective TEXT NOT NULL,
    geography TEXT NOT NULL, status TEXT NOT NULL DEFAULT 'draft',
    stage TEXT NOT NULL DEFAULT 'collect', progress INTEGER NOT NULL DEFAULT 0,
    error TEXT, created_at TEXT NOT NULL, updated_at TEXT NOT NULL
  );
  CREATE TABLE IF NOT EXISTS documents (
    id TEXT PRIMARY KEY, project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
    company TEXT NOT NULL, year INTEGER NOT NULL, filename TEXT NOT NULL,
    path TEXT NOT NULL, pages INTEGER NOT NULL, characters INTEGER NOT NULL,
    raw_text TEXT NOT NULL, created_at TEXT NOT NULL
  );
  CREATE TABLE IF NOT EXISTS evidence (
    id TEXT PRIMARY KEY, project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
    document_id TEXT NOT NULL REFERENCES documents(id) ON DELETE CASCADE,
    page INTEGER NOT NULL DEFAULT 0, content TEXT NOT NULL, normalized TEXT NOT NULL,
    fingerprint TEXT NOT NULL, is_noise INTEGER NOT NULL DEFAULT 0,
    confidence REAL NOT NULL DEFAULT 0.7, created_at TEXT NOT NULL
  );
  CREATE TABLE IF NOT EXISTS claims (
    id TEXT PRIMARY KEY, project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
    evidence_id TEXT NOT NULL REFERENCES evidence(id) ON DELETE CASCADE,
    company TEXT NOT NULL, metric TEXT NOT NULL, value REAL NOT NULL,
    unit TEXT NOT NULL, year INTEGER NOT NULL, confidence REAL NOT NULL
  );
  CREATE TABLE IF NOT EXISTS work_items (
    id TEXT PRIMARY KEY, project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
    type TEXT NOT NULL, title TEXT NOT NULL, description TEXT NOT NULL,
    priority TEXT NOT NULL, status TEXT NOT NULL DEFAULT 'open', payload TEXT NOT NULL,
    decision TEXT, created_at TEXT NOT NULL, resolved_at TEXT
  );
  CREATE TABLE IF NOT EXISTS insights (
    id TEXT PRIMARY KEY, project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
    category TEXT NOT NULL, title TEXT NOT NULL, body TEXT NOT NULL,
    confidence REAL NOT NULL, evidence_ids TEXT NOT NULL, created_at TEXT NOT NULL
  );
  CREATE TABLE IF NOT EXISTS reports (
    project_id TEXT PRIMARY KEY REFERENCES projects(id) ON DELETE CASCADE,
    content TEXT NOT NULL, created_at TEXT NOT NULL
  );
  CREATE TABLE IF NOT EXISTS sources (
    id TEXT PRIMARY KEY, project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
    kind TEXT NOT NULL, title TEXT NOT NULL, uri TEXT, company TEXT, status TEXT NOT NULL DEFAULT 'pending',
    classification TEXT NOT NULL DEFAULT 'public', license TEXT, created_at TEXT NOT NULL, updated_at TEXT NOT NULL
  );
  CREATE TABLE IF NOT EXISTS source_versions (
    id TEXT PRIMARY KEY, source_id TEXT NOT NULL REFERENCES sources(id) ON DELETE CASCADE,
    version INTEGER NOT NULL, checksum TEXT NOT NULL, content TEXT NOT NULL, metadata TEXT NOT NULL DEFAULT '{}',
    created_at TEXT NOT NULL, UNIQUE(source_id,version)
  );
  CREATE TABLE IF NOT EXISTS surveys (
    id TEXT PRIMARY KEY, project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
    title TEXT NOT NULL, description TEXT NOT NULL DEFAULT '', status TEXT NOT NULL DEFAULT 'draft',
    token TEXT UNIQUE, created_at TEXT NOT NULL, updated_at TEXT NOT NULL
  );
  CREATE TABLE IF NOT EXISTS survey_questions (
    id TEXT PRIMARY KEY, survey_id TEXT NOT NULL REFERENCES surveys(id) ON DELETE CASCADE,
    position INTEGER NOT NULL, type TEXT NOT NULL, label TEXT NOT NULL, required INTEGER NOT NULL DEFAULT 0,
    options TEXT NOT NULL DEFAULT '[]'
  );
  CREATE TABLE IF NOT EXISTS survey_responses (
    id TEXT PRIMARY KEY, survey_id TEXT NOT NULL REFERENCES surveys(id) ON DELETE CASCADE,
    answers TEXT NOT NULL, source TEXT NOT NULL DEFAULT 'public', submitted_at TEXT NOT NULL
  );
  CREATE TABLE IF NOT EXISTS research_topics (
    id TEXT PRIMARY KEY, project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
    name TEXT NOT NULL, demand REAL NOT NULL DEFAULT 0, readiness REAL NOT NULL DEFAULT 0,
    status TEXT NOT NULL DEFAULT 'draft', recommendation TEXT NOT NULL DEFAULT '', created_at TEXT NOT NULL
  );
  CREATE TABLE IF NOT EXISTS research_requirements (
    id TEXT PRIMARY KEY, topic_id TEXT NOT NULL REFERENCES research_topics(id) ON DELETE CASCADE,
    code TEXT NOT NULL, label TEXT NOT NULL, description TEXT NOT NULL, essential INTEGER NOT NULL DEFAULT 1,
    status TEXT NOT NULL DEFAULT 'missing', evidence_ids TEXT NOT NULL DEFAULT '[]'
  );
  CREATE TABLE IF NOT EXISTS collection_tasks (
    id TEXT PRIMARY KEY, project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
    requirement_id TEXT REFERENCES research_requirements(id) ON DELETE SET NULL,
    title TEXT NOT NULL, deliverable TEXT NOT NULL, acceptance_test TEXT NOT NULL,
    owner TEXT NOT NULL DEFAULT 'Research analyst', priority TEXT NOT NULL DEFAULT 'medium', status TEXT NOT NULL DEFAULT 'not_started'
  );
  CREATE TABLE IF NOT EXISTS monitors (
    id TEXT PRIMARY KEY, project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
    source_id TEXT NOT NULL REFERENCES sources(id) ON DELETE CASCADE,
    cadence_minutes INTEGER NOT NULL DEFAULT 1440, enabled INTEGER NOT NULL DEFAULT 1,
    next_run_at TEXT NOT NULL, last_run_at TEXT, last_status TEXT, created_at TEXT NOT NULL
  );
  CREATE TABLE IF NOT EXISTS jobs (
    id TEXT PRIMARY KEY, project_id TEXT REFERENCES projects(id) ON DELETE CASCADE,
    type TEXT NOT NULL, payload TEXT NOT NULL DEFAULT '{}', status TEXT NOT NULL DEFAULT 'queued',
    attempts INTEGER NOT NULL DEFAULT 0, available_at TEXT NOT NULL, locked_at TEXT, heartbeat_at TEXT,
    error TEXT, created_at TEXT NOT NULL, completed_at TEXT
  );
  CREATE TABLE IF NOT EXISTS job_events (
    id TEXT PRIMARY KEY, job_id TEXT NOT NULL REFERENCES jobs(id) ON DELETE CASCADE,
    level TEXT NOT NULL, message TEXT NOT NULL, data TEXT NOT NULL DEFAULT '{}', created_at TEXT NOT NULL
  );
  CREATE TABLE IF NOT EXISTS audit_events (
    id TEXT PRIMARY KEY, project_id TEXT REFERENCES projects(id) ON DELETE CASCADE,
    actor TEXT NOT NULL, action TEXT NOT NULL, object_type TEXT NOT NULL, object_id TEXT,
    reason TEXT, data TEXT NOT NULL DEFAULT '{}', created_at TEXT NOT NULL
  );
  CREATE TABLE IF NOT EXISTS report_drafts (
    project_id TEXT PRIMARY KEY REFERENCES projects(id) ON DELETE CASCADE,
    content TEXT NOT NULL, updated_at TEXT NOT NULL
  );
  CREATE TABLE IF NOT EXISTS publication_snapshots (
    id TEXT PRIMARY KEY, project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
    version INTEGER NOT NULL, content TEXT NOT NULL, created_at TEXT NOT NULL, UNIQUE(project_id,version)
  );
  CREATE TABLE IF NOT EXISTS source_assessments (
    id TEXT PRIMARY KEY, project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
    source_id TEXT NOT NULL REFERENCES sources(id) ON DELETE CASCADE,
    overall_score REAL NOT NULL, quality_score REAL NOT NULL, relevance_score REAL NOT NULL,
    completeness_score REAL NOT NULL, freshness_score REAL NOT NULL,
    confidence REAL NOT NULL DEFAULT 0, method TEXT NOT NULL, model TEXT,
    reasons TEXT NOT NULL DEFAULT '[]', raw_answers TEXT NOT NULL DEFAULT '[]', assessed_at TEXT NOT NULL
  );
  CREATE TABLE IF NOT EXISTS evidence_health_runs (
    id TEXT PRIMARY KEY, project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
    overall_score REAL NOT NULL, quality_score REAL NOT NULL, relevance_score REAL NOT NULL,
    completeness_score REAL NOT NULL, freshness_score REAL NOT NULL, coverage_score REAL NOT NULL,
    source_count INTEGER NOT NULL, gap_count INTEGER NOT NULL, method TEXT NOT NULL,
    summary TEXT NOT NULL DEFAULT '{}', created_at TEXT NOT NULL
  );
  CREATE TABLE IF NOT EXISTS knowledge_gaps (
    id TEXT PRIMARY KEY, project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
    gap_key TEXT NOT NULL, topic TEXT NOT NULL, dimension TEXT NOT NULL, severity TEXT NOT NULL,
    description TEXT NOT NULL, missing_entities TEXT NOT NULL DEFAULT '[]',
    status TEXT NOT NULL DEFAULT 'open', first_seen_at TEXT NOT NULL, last_seen_at TEXT NOT NULL,
    resolved_at TEXT, UNIQUE(project_id,gap_key)
  );
  CREATE INDEX IF NOT EXISTS idx_sources_project ON sources(project_id);
  CREATE INDEX IF NOT EXISTS idx_source_assessments_latest ON source_assessments(project_id,source_id,assessed_at);
  CREATE INDEX IF NOT EXISTS idx_health_runs_project ON evidence_health_runs(project_id,created_at);
  CREATE INDEX IF NOT EXISTS idx_knowledge_gaps_project ON knowledge_gaps(project_id,status,severity);
  CREATE INDEX IF NOT EXISTS idx_jobs_queue ON jobs(status,available_at);
  CREATE INDEX IF NOT EXISTS idx_audit_project ON audit_events(project_id,created_at);
`);

// Added after the first release; CREATE TABLE IF NOT EXISTS does not alter an existing database.
for (const column of ["analyst TEXT", "run_metrics TEXT", "baseline_minutes REAL"]) {
  try { db.exec(`ALTER TABLE projects ADD COLUMN ${column}`); } catch { /* column already exists */ }
}
// Claims are rebuilt on every run, so existing rows need no backfill: kpi is the headline KPI a claim reports (or null),
// base_value the comparable value (money in millions).
for (const column of ["kpi TEXT", "currency TEXT", "base_value REAL"]) {
  try { db.exec(`ALTER TABLE claims ADD COLUMN ${column}`); } catch { /* column already exists */ }
}

const json = <T>(value: string | null): T | null => (value ? JSON.parse(value) as T : null);
type DbValue = string | number | bigint | Uint8Array | null;
const all = <T>(sql: string, ...params: DbValue[]) => db.prepare(sql).all(...params) as T[];
const get = <T>(sql: string, ...params: DbValue[]) => db.prepare(sql).get(...params) as T | undefined;

export function createProject(input: { name: string; objective: string; geography: string }): Project {
  const now = new Date().toISOString();
  const project: Project = { id: crypto.randomUUID(), ...input, status: "draft", stage: "collect", progress: 0, created_at: now, updated_at: now };
  db.prepare(`INSERT INTO projects (id,name,objective,geography,status,stage,progress,created_at,updated_at) VALUES (?,?,?,?,?,?,?,?,?)`)
    .run(project.id, project.name, project.objective, project.geography, project.status, project.stage, project.progress, now, now);
  return project;
}

export function listProjects(): Project[] {
  return all<Project>("SELECT * FROM projects ORDER BY updated_at DESC");
}

export function projectExists(id: string): boolean {
  return Boolean(get("SELECT id FROM projects WHERE id=?", id));
}

export function getProject(id: string): ProjectDetail | null {
  const project = get<Project>("SELECT id,name,objective,geography,status,stage,progress,analyst,baseline_minutes,created_at,updated_at FROM projects WHERE id=?", id);
  if (!project) return null;
  const documents = all<Document>("SELECT id,project_id,company,year,filename,pages,characters,created_at FROM documents WHERE project_id=? ORDER BY company", id);
  const rawItems = all<Omit<WorkItem, "payload" | "decision"> & { payload: string; decision: string | null }>("SELECT id,project_id,type,title,description,priority,status,payload,decision,created_at FROM work_items WHERE project_id=? ORDER BY status='open' DESC, created_at DESC", id);
  const workItems = rawItems.map(item => ({ ...item, payload: json<Record<string, unknown>>(item.payload) || {}, decision: json<Record<string, unknown>>(item.decision) }));
  const rawInsights = all<Omit<Insight, "evidence_ids"> & { evidence_ids: string }>("SELECT id,project_id,category,title,body,confidence,evidence_ids FROM insights WHERE project_id=? ORDER BY category", id);
  const insights = rawInsights.map(item => ({ ...item, evidence_ids: json<string[]>(item.evidence_ids) || [] }));
  const report = get<{ content: string; created_at: string }>("SELECT content,created_at FROM reports WHERE project_id=?", id) || null;
  const stats = {
    evidence: Number(get<{ n: number }>("SELECT COUNT(*) n FROM evidence WHERE project_id=?", id)?.n || 0),
    cleanEvidence: Number(get<{ n: number }>("SELECT COUNT(*) n FROM evidence WHERE project_id=? AND is_noise=0", id)?.n || 0),
    numericClaims: Number(get<{ n: number }>("SELECT COUNT(*) n FROM claims WHERE project_id=?", id)?.n || 0),
    openReviews: Number(get<{ n: number }>("SELECT COUNT(*) n FROM work_items WHERE project_id=? AND status='open'", id)?.n || 0),
    surveys: Number(get<{ n: number }>("SELECT COUNT(*) n FROM surveys WHERE project_id=?", id)?.n || 0),
    topics: Number(get<{ n: number }>("SELECT COUNT(*) n FROM research_topics WHERE project_id=?", id)?.n || 0),
    sources: Number(get<{ n: number }>("SELECT COUNT(*) n FROM (SELECT id FROM documents WHERE project_id=? UNION SELECT id FROM sources WHERE project_id=?)", id, id)?.n || 0),
    publications: Number(get<{ n: number }>("SELECT COUNT(*) n FROM publication_snapshots WHERE project_id=?", id)?.n || 0),
    monitors: Number(get<{ n: number }>("SELECT COUNT(*) n FROM monitors WHERE project_id=? AND enabled=1", id)?.n || 0),
  };
  const run = json<RunRecord>(get<{ run_metrics: string | null }>("SELECT run_metrics FROM projects WHERE id=?", id)?.run_metrics ?? null);
  const metrics = buildMetrics({ run, baselineMinutes: project.baseline_minutes ?? null, analyst: project.analyst ?? null, documents: documents.length, passages: stats.cleanEvidence, claims: stats.numericClaims, workItems, insights,
    evidenceIds: new Set(all<{ id: string }>("SELECT id FROM evidence WHERE project_id=?", id).map(x => x.id)) });
  // Stale: a source was added after the last run started, so the run (and any report built from it, even one delivered
  // after review) has not processed it. Compared with the run start, not the report time, to cover uploads during review.
  const runStart = run?.stages.collect?.startedAt;
  const stale = Boolean(runStart && documents.some(doc => doc.created_at > runStart));
  return { ...project, documents, workItems, insights, report, stale, stats, metrics };
}

export function addDocument(row: { projectId: string; company: string; year: number; filename: string; path: string; pages: number; text: string }): Document {
  const id = crypto.randomUUID(), now = new Date().toISOString();
  db.prepare(`INSERT INTO documents (id,project_id,company,year,filename,path,pages,characters,raw_text,created_at) VALUES (?,?,?,?,?,?,?,?,?,?)`)
    .run(id, row.projectId, row.company, row.year, row.filename, row.path, row.pages, row.text.length, row.text, now);
  touchProject(row.projectId);
  return { id, project_id: row.projectId, company: row.company, year: row.year, filename: row.filename, pages: row.pages, characters: row.text.length, created_at: now };
}

export function getDatabase() { return db; }
export function queryAll<T>(sql: string, ...params: DbValue[]) { return all<T>(sql, ...params); }
export function queryOne<T>(sql: string, ...params: DbValue[]) { return get<T>(sql, ...params); }
export function execute(sql: string, ...params: DbValue[]) { return db.prepare(sql).run(...params); }
export function transaction(fn: () => void) { db.exec("BEGIN IMMEDIATE"); try { fn(); db.exec("COMMIT"); } catch (error) { db.exec("ROLLBACK"); throw error; } }
export function touchProject(id: string, patch: Partial<Pick<Project, "status" | "stage" | "progress">> = {}) {
  const entries = Object.entries(patch); const now = new Date().toISOString();
  const set = entries.map(([key]) => `${key}=?`).concat("updated_at=?").join(",");
  db.prepare(`UPDATE projects SET ${set} WHERE id=?`).run(...entries.map(([, value]) => value), now, id);
}
export function dataRoot() { return root; }
