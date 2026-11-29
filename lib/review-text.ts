// Plain-language descriptions of review decisions, shared by the workspace, governance and report views.
// Pure: no database or Node imports, so client components can use it.
import type { WorkItem } from "./types";

type Decision = { selectedClaimId?: string; note?: string; carriedOver?: boolean; batch?: boolean };
type Option = { id: string; evidence_id: string; metric: string; value: number; unit: string };

/** Evidence passages are cited by the first 8 characters of their id, e.g. "E-1a2b3c4d". */
export const evidenceRef = (id: string) => `E-${id.slice(0, 8)}`;
const figure = (option: Option) => `${option.value} ${option.unit}`;

/**
 * Corrections to attach wherever a superseded passage is cited, keyed by evidence id. After a reviewer resolves a
 * conflicting figure, every passage that stated another value is superseded: by the chosen value, or by the exclusion.
 */
export function supersededNotes(items: Array<Pick<WorkItem, "type" | "status" | "payload" | "decision">>): Map<string, string> {
  const notes = new Map<string, string>();
  for (const item of items.filter(x => x.type === "metric_conflict" && x.status !== "open")) {
    const options = (item.payload.options || []) as Option[], decision = item.decision as Decision | null;
    const selected = item.status === "approved" ? options.find(o => o.id === decision?.selectedClaimId) : undefined;
    for (const alt of options.filter(o => o !== selected)) {
      const correction = selected
        ? `passage ${evidenceRef(alt.evidence_id)} reports ${alt.metric.trim()} as ${figure(alt)}; reviewer-validated value is ${figure(selected)}`
        : `passage ${evidenceRef(alt.evidence_id)} reports ${alt.metric.trim()} as ${figure(alt)}; this figure was excluded on review`;
      notes.set(alt.evidence_id, [notes.get(alt.evidence_id), correction].filter(Boolean).join("; "));
    }
  }
  return notes;
}

/** One line describing how a resolved review item was decided, e.g. "Using 98.7 billion · Restated figure". */
export function resolutionText(item: Pick<WorkItem, "status" | "payload" | "decision">): string {
  const decision = item.decision as Decision | null;
  const chosen = ((item.payload.options || []) as Option[]).find(x => x.id === decision?.selectedClaimId);
  return [
    item.status === "approved" && chosen ? `Using ${chosen.value} ${chosen.unit}` : "",
    decision?.note,
    decision?.batch ? "Approved in a batch" : "",
    decision?.carriedOver ? "Carried over from an earlier review" : "",
  ].filter(Boolean).join(" · ") || "Decision recorded";
}

/** Shown wherever a report is displayed or exported while a source added after the last run is still unprocessed. */
export const STALE_NOTICE = "Sources were added after the last pipeline run, so they are not in this report yet. Rerun the pipeline to include them.";

/** Markdown leaves the app as a file, so an out-of-date export carries its own warning at the top. */
export const withStaleNotice = (markdown: string, stale: boolean): string => stale ? `> **Out of date:** ${STALE_NOTICE}\n\n${markdown}` : markdown;
