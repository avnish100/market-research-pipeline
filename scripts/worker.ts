import { execute, queryAll, queryOne, transaction } from "../lib/db";
import { loadEnvConfig } from "@next/env";
import { runEvidenceHealth } from "../lib/evidence-health";
import { runPipeline } from "../lib/pipeline";
import { audit, enqueue, enqueueEvidenceHealth, refreshSource } from "../lib/research";

type Job = { id: string; project_id: string | null; type: string; payload: string; attempts: number };
const workerId = `worker-${process.pid}`;
loadEnvConfig(process.cwd());

function scheduleDueMonitors() {
  const timestamp = new Date().toISOString();
  const due = queryAll<{ id: string; project_id: string; source_id: string; cadence_minutes: number }>("SELECT id,project_id,source_id,cadence_minutes FROM monitors WHERE enabled=1 AND next_run_at<=?", timestamp);
  for (const monitor of due) transaction(() => {
    enqueue("source_refresh", monitor.project_id, { sourceId: monitor.source_id, monitorId: monitor.id });
    execute("UPDATE monitors SET next_run_at=? WHERE id=?", new Date(Date.now() + monitor.cadence_minutes * 60_000).toISOString(), monitor.id);
  });
}

/** A daily safety net in addition to event-driven rescoring after source and pipeline changes. */
function scheduleEvidenceHealth() {
  const cutoff = new Date(Date.now() - 24 * 60 * 60_000).toISOString();
  const projects = queryAll<{ id: string }>(`SELECT p.id FROM projects p WHERE EXISTS (SELECT 1 FROM sources s WHERE s.project_id=p.id)
    AND NOT EXISTS (SELECT 1 FROM evidence_health_runs h WHERE h.project_id=p.id AND h.created_at>?)`, cutoff);
  for (const project of projects) enqueueEvidenceHealth(project.id, "Daily evidence health check");
}

function claim(): Job | null {
  let job: Job | null = null;
  transaction(() => {
    job = queryOne<Job>("SELECT id,project_id,type,payload,attempts FROM jobs WHERE status='queued' AND available_at<=? ORDER BY created_at LIMIT 1", new Date().toISOString()) || null;
    if (job) execute("UPDATE jobs SET status='running',locked_at=?,heartbeat_at=?,attempts=attempts+1 WHERE id=?", workerId, new Date().toISOString(), job.id);
  });
  return job;
}

function event(jobId: string, level: string, message: string, data: Record<string, unknown> = {}) {
  execute("INSERT INTO job_events (id,job_id,level,message,data,created_at) VALUES (?,?,?,?,?,?)", crypto.randomUUID(), jobId, level, message, JSON.stringify(data), new Date().toISOString());
}

async function processJob(job: Job) {
  event(job.id, "info", `Started ${job.type}`);
  try {
    const payload = JSON.parse(job.payload) as Record<string, string>;
    if (job.type === "source_refresh") {
      const result = await refreshSource(payload.sourceId);
      event(job.id, "success", result.changed ? `Detected source version ${result.version}` : "Source is unchanged", result);
      if (payload.monitorId) execute("UPDATE monitors SET last_run_at=?,last_status=? WHERE id=?", new Date().toISOString(), result.changed ? "changed" : "unchanged", payload.monitorId);
    } else if (job.type === "pipeline_run" && job.project_id) {
      await runPipeline(job.project_id);
      event(job.id, "success", "Research pipeline and evidence health scoring completed");
    } else if (job.type === "evidence_health" && job.project_id) {
      const health = await runEvidenceHealth(job.project_id, payload.reason || "Scheduled evidence health assessment");
      event(job.id, "success", `Evidence health scored ${health.run?.overall_score ?? 0}/100 with ${health.gaps.length} open gaps`, { runId: health.run?.id, method: health.run?.method });
    } else throw new Error(`Unsupported job type: ${job.type}`);
    execute("UPDATE jobs SET status='complete',completed_at=? WHERE id=?", new Date().toISOString(), job.id);
    if (job.project_id) audit(job.project_id, "job.completed", "job", job.id, null, { type: job.type });
  } catch (error) {
    const message = error instanceof Error ? error.message : "Job failed";
    event(job.id, "error", message);
    if (job.attempts < 2) execute("UPDATE jobs SET status='queued',error=?,available_at=?,locked_at=NULL WHERE id=?", message, new Date(Date.now() + 60_000).toISOString(), job.id);
    else execute("UPDATE jobs SET status='failed',error=?,completed_at=? WHERE id=?", message, new Date().toISOString(), job.id);
  }
}

async function tick() {
  scheduleDueMonitors();
  scheduleEvidenceHealth();
  const job = claim();
  if (job) await processJob(job);
}

console.log(`Research worker ready (${workerId})`);
tick();
setInterval(tick, 2000);
