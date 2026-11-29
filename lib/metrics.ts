// Pure run-metrics calculations, shared by the API, the report and the client (no database or Node imports here).
import type { Insight, RunMetrics, RunRecord, Stage, WorkItem } from "./types";

export const STAGE_LABELS: Record<Stage, string> = { collect: "Collect", clean: "Clean", validate: "Validate", analyze: "Analyse", structure: "Review set-up", deliver: "Deliver" };

export function buildMetrics(input: {
  run: RunRecord | null; baselineMinutes: number | null; analyst: string | null;
  documents: number; passages: number; claims: number;
  workItems: Pick<WorkItem, "type" | "status" | "decision">[]; insights: Pick<Insight, "evidence_ids">[]; evidenceIds: Set<string>;
}): RunMetrics {
  const { run, workItems, insights, baselineMinutes } = input;
  const stages = (Object.keys(STAGE_LABELS) as Stage[]).map(stage => {
    const timing = run?.stages[stage];
    return { stage, label: STAGE_LABELS[stage], startedAt: timing?.startedAt ?? null, endedAt: timing?.endedAt ?? null, ms: timing?.endedAt ? Date.parse(timing.endedAt) - Date.parse(timing.startedAt) : null };
  });
  const timed = stages.filter(x => x.ms !== null);
  const pipelineMs = timed.length ? timed.reduce((sum, x) => sum + x.ms!, 0) : null;

  const resolved = workItems.filter(x => x.status !== "open");
  const durations = resolved.map(x => x.decision?.durationSeconds).filter((x): x is number => typeof x === "number");
  const open = workItems.length - resolved.length;
  // Null (not zero) when decisions exist but none was timed, so unmeasured effort never reads as free.
  const reviewMs = resolved.length && !durations.length ? null : Math.round(durations.reduce((sum, x) => sum + x, 0) * 1000);

  // Time saved is only meaningful once the report is finished: pipeline done and no decision outstanding.
  const finished = Boolean(run?.stages.deliver?.endedAt) && !open;
  const savedMs = finished && baselineMinutes !== null && pipelineMs !== null ? baselineMinutes * 60_000 - pipelineMs - (reviewMs ?? 0) : null;

  return {
    recorded: Boolean(run), stages, pipelineMs,
    documents: input.documents, passages: input.passages, claims: input.claims,
    conflicts: workItems.filter(x => x.type === "metric_conflict").length,
    approved: workItems.filter(x => x.status === "approved").length,
    rejected: workItems.filter(x => x.status === "rejected").length,
    open,
    carriedOver: resolved.filter(x => x.decision?.carriedOver).length,
    reviewMs, untimedDecisions: resolved.length - durations.length,
    insights: insights.length,
    traceableInsights: insights.filter(x => x.evidence_ids.length && x.evidence_ids.every(id => input.evidenceIds.has(id))).length,
    analystKind: run?.analyst ?? null, analyst: input.analyst,
    droppedInsights: run?.droppedInsights ?? null, removedCitations: run?.removedCitations ?? null,
    events: run?.events ?? [],
    gaps: run?.gaps ?? [],
    baselineMinutes, savedMs,
  };
}

export function formatDuration(ms: number | null): string {
  if (ms === null) return "—";
  const sign = ms < 0 ? "−" : "", abs = Math.abs(ms);
  if (abs < 1000) return `${sign}${Math.round(abs)} ms`;
  if (abs < 59_950) return `${sign}${(abs / 1000).toFixed(1)} s`;
  const seconds = Math.round(abs / 1000);
  if (seconds < 3600) return `${sign}${Math.floor(seconds / 60)} min ${seconds % 60} s`;
  const minutes = Math.round(abs / 60_000);
  return `${sign}${Math.floor(minutes / 60)} h ${minutes % 60} min`;
}

export const share = (part: number, whole: number) => whole ? `${Math.round((part / whole) * 100)}% (${part} of ${whole})` : "—";
