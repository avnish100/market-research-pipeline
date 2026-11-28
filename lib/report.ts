import { getProject, queryAll, queryOne } from "./db";
import { formatDuration, share } from "./metrics";

type ClaimOption = { id: string; evidence_id: string; company: string; metric: string; value: number; unit: string; year: number };
type Decision = { action: "approve" | "reject"; selectedClaimId?: string; note?: string; carriedOver?: boolean };
type Resolution = { title: string; status: string; selected: ClaimOption | null; alternatives: ClaimOption[]; note?: string };

const ref = (id: string) => `E-${id.slice(0, 8)}`;
const figure = (claim: ClaimOption) => `${claim.value} ${claim.unit}`;

export function buildReport(projectId: string): string {
  const project = queryOne<{ name: string; objective: string; geography: string; created_at: string }>("SELECT name,objective,geography,created_at FROM projects WHERE id=?", projectId);
  if (!project) throw new Error("Project not found");
  const documents = queryAll<{ company: string; year: number; filename: string }>("SELECT company,year,filename FROM documents WHERE project_id=? ORDER BY company,year DESC", projectId);
  const insights = queryAll<{ category: string; title: string; body: string; confidence: number; evidence_ids: string }>("SELECT category,title,body,confidence,evidence_ids FROM insights WHERE project_id=? ORDER BY category", projectId);
  const decisions = queryAll<{ type: string; title: string; status: string; payload: string; decision: string | null }>("SELECT type,title,status,payload,decision FROM work_items WHERE project_id=? ORDER BY created_at", projectId);
  const evidenceCount = queryOne<{ n: number }>("SELECT COUNT(*) n FROM evidence WHERE project_id=? AND is_noise=0", projectId)?.n || 0;

  // Reviewer decisions on conflicting figures: the selected claim is authoritative; the others are superseded.
  const byRow = new Map<(typeof decisions)[number], Resolution>();
  const resolutions: Resolution[] = decisions.filter(x => x.type === "metric_conflict" && x.status !== "open").map(x => {
    const options = (JSON.parse(x.payload) as { options?: ClaimOption[] }).options || [];
    const decision = x.decision ? JSON.parse(x.decision) as Decision : null;
    const selected = x.status === "approved" ? options.find(o => o.id === decision?.selectedClaimId) || null : null;
    const resolution = { title: x.title, status: x.status, selected, alternatives: options.filter(o => o !== selected), note: decision?.note };
    byRow.set(x, resolution);
    return resolution;
  });
  const superseded = new Map<string, string>();
  for (const r of resolutions) for (const alt of r.alternatives) {
    const correction = r.selected
      ? `passage ${ref(alt.evidence_id)} reports ${alt.metric.trim()} as ${figure(alt)}; reviewer-validated value is ${figure(r.selected)}`
      : `passage ${ref(alt.evidence_id)} reports ${alt.metric.trim()} as ${figure(alt)}; this figure was excluded on review`;
    superseded.set(alt.evidence_id, [superseded.get(alt.evidence_id), correction].filter(Boolean).join("; "));
  }

  const sections = new Map<string, typeof insights>();
  for (const insight of insights) sections.set(insight.category, [...(sections.get(insight.category) || []), insight]);
  const body = [...sections.entries()].map(([category, rows]) => `## ${category}\n\n${rows.map(row => {
    const ids: string[] = JSON.parse(row.evidence_ids);
    const notes = ids.map(id => superseded.get(id)).filter(Boolean);
    return `### ${row.title}\n\n${row.body}\n\n*Confidence: ${Math.round(row.confidence * 100)}% · Evidence: ${ids.map(ref).join(", ")}*${notes.length ? `\n\n> **Reviewer correction:** ${notes.join("; ")}.` : ""}`;
  }).join("\n\n")}`).join("\n\n");

  const validated = resolutions.length ? `## Validated figures\n\n| Company | Year | Metric | Value used | Source | Superseded values |\n|---|---|---|---|---|---|\n${resolutions.map(r => {
    const base = r.selected || r.alternatives[0];
    const others = r.alternatives.map(a => `${figure(a)} (${ref(a.evidence_id)})`).join(", ") || "—";
    return base ? `| ${base.company} | ${base.year} | ${(r.selected || base).metric.trim()} | ${r.selected ? `**${figure(r.selected)}**` : "*Excluded*"} | ${r.selected ? ref(r.selected.evidence_id) : "—"} | ${others} |` : "";
  }).filter(Boolean).join("\n")}\n\n` : "";

  const record = decisions.length ? decisions.map(x => {
    const decision = x.decision ? JSON.parse(x.decision) as Decision : null;
    const chosen = byRow.get(x)?.selected;
    const detail = [chosen ? `selected ${figure(chosen)}` : "", decision?.note || (decision ? "decision recorded" : ""), decision?.carriedOver ? "carried over from an earlier review" : ""].filter(Boolean).join(" · ");
    return `- **${x.title}** — ${x.status}${detail ? ` (${detail})` : ""}`;
  }).join("\n") : "- No manual review items were triggered.";

  const m = getProject(projectId)!.metrics;
  const synthetic = queryOne<{ n: number }>("SELECT COUNT(*) n FROM documents WHERE project_id=? AND instr(raw_text,'SYNTHETIC HACKATHON DATASET')=0", projectId)?.n === 0;
  const table = (rows: Array<[string, string | number]>) => `| Measure | Value |\n|---|---|\n${rows.map(([label, value]) => `| ${label} | ${value} |`).join("\n")}`;
  const runMetrics = m.recorded ? `### Run metrics\n\n${table([
    ["Pipeline time (excludes upload and waiting for review)", formatDuration(m.pipelineMs)],
    ...m.stages.map(s => [`Stage: ${s.label}`, formatDuration(s.ms)] as [string, string]),
    ["Reviewer time", `${formatDuration(m.reviewMs)}${m.untimedDecisions ? ` (${m.untimedDecisions} decision(s) not timed)` : ""}`],
    ["Manual baseline", m.baselineMinutes === null ? "Not entered" : formatDuration(m.baselineMinutes * 60_000)],
    ["Time saved (baseline − pipeline − reviewer)", formatDuration(m.savedMs)],
    ["Documents / evidence passages / numeric claims", `${m.documents} / ${m.passages} / ${m.claims}`],
    ["Conflicts found", m.conflicts],
    ["Review items approved / rejected", `${m.approved} / ${m.rejected}${m.carriedOver ? ` (${m.carriedOver} carried over)` : ""}`],
    ["Insights with valid evidence links", share(m.traceableInsights, m.insights)],
    ["LLM insights dropped for invalid citations", m.droppedInsights === null ? "n/a (offline analyst)" : m.droppedInsights],
    ["Analyst", m.analyst || "—"],
  ])}${synthetic ? "\n\n*These results come from synthetic sample reports and have not been validated on real filings.*" : ""}\n\n` : "";

  return `# ${project.name}\n\n**Market research report · ${project.geography}**  \nGenerated ${new Date().toLocaleDateString("en-GB", { dateStyle: "long" })}\n\n## Executive brief\n\n${project.objective}\n\nThis report synthesizes ${evidenceCount} cleaned evidence passages from ${documents.length} annual reports. Findings are source-linked and confidence-scored; reviewer decisions are recorded in the methodology appendix.\n\n${body || "## Findings\n\nNo sufficiently supported insight was identified."}\n\n${validated}## Source register\n\n${documents.map(doc => `- ${doc.company}, ${doc.year}: ${doc.filename}`).join("\n")}\n\n## Methodology and review record\n\nThe pipeline extracted text from uploaded PDFs, removed common boilerplate and duplicate passages, detected numeric claims, flagged inconsistent figures, synthesized themes, and required human resolution of material exceptions. Where reviewers selected between conflicting figures, the selected value appears in the validated figures table and supersedes the alternative wherever that passage is cited.\n\n${record}\n\n${runMetrics}---\n*Axon Research OS proof of concept. Validate material conclusions against the original filings before external use.*\n`;
}
