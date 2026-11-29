// Plain-language descriptions of review decisions, shared by the workspace, governance and report views.
// Pure: no database or Node imports, so client components can use it.
import type { WorkItem } from "./types";

type Decision = { selectedClaimId?: string; note?: string; carriedOver?: boolean; batch?: boolean };
type Option = { id: string; value: number; unit: string };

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
