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
`);

// Added after the first release; CREATE TABLE IF NOT EXISTS does not alter an existing database.
for (const column of ["analyst TEXT", "run_metrics TEXT", "baseline_minutes REAL"]) {
  try { db.exec(`ALTER TABLE projects ADD COLUMN ${column}`); } catch { /* column already exists */ }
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
  };
  const run = json<RunRecord>(get<{ run_metrics: string | null }>("SELECT run_metrics FROM projects WHERE id=?", id)?.run_metrics ?? null);
  const metrics = buildMetrics({ run, baselineMinutes: project.baseline_minutes ?? null, analyst: project.analyst ?? null, documents: documents.length, passages: stats.cleanEvidence, claims: stats.numericClaims, workItems, insights,
    evidenceIds: new Set(all<{ id: string }>("SELECT id FROM evidence WHERE project_id=?", id).map(x => x.id)) });
  return { ...project, documents, workItems, insights, report, stats, metrics };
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
