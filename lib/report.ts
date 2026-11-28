import { queryAll, queryOne } from "./db";

export function buildReport(projectId: string): string {
  const project = queryOne<{ name: string; objective: string; geography: string; created_at: string }>("SELECT name,objective,geography,created_at FROM projects WHERE id=?", projectId);
  if (!project) throw new Error("Project not found");
  const documents = queryAll<{ company: string; year: number; filename: string }>("SELECT company,year,filename FROM documents WHERE project_id=? ORDER BY company,year DESC", projectId);
  const insights = queryAll<{ category: string; title: string; body: string; confidence: number; evidence_ids: string }>("SELECT category,title,body,confidence,evidence_ids FROM insights WHERE project_id=? ORDER BY category", projectId);
  const decisions = queryAll<{ title: string; status: string; decision: string | null }>("SELECT title,status,decision FROM work_items WHERE project_id=? ORDER BY created_at", projectId);
  const evidenceCount = queryOne<{ n: number }>("SELECT COUNT(*) n FROM evidence WHERE project_id=? AND is_noise=0", projectId)?.n || 0;

  const sections = new Map<string, typeof insights>();
  for (const insight of insights) sections.set(insight.category, [...(sections.get(insight.category) || []), insight]);
  const body = [...sections.entries()].map(([category, rows]) => `## ${category}\n\n${rows.map(row => `### ${row.title}\n\n${row.body}\n\n*Confidence: ${Math.round(row.confidence * 100)}% · Evidence: ${JSON.parse(row.evidence_ids).map((id: string) => `E-${id.slice(0, 8)}`).join(", ")}*`).join("\n\n")}`).join("\n\n");

  return `# ${project.name}\n\n**Market research report · ${project.geography}**  \nGenerated ${new Date().toLocaleDateString("en-GB", { dateStyle: "long" })}\n\n## Executive brief\n\n${project.objective}\n\nThis report synthesizes ${evidenceCount} cleaned evidence passages from ${documents.length} annual reports. Findings are source-linked and confidence-scored; reviewer decisions are recorded in the methodology appendix.\n\n${body || "## Findings\n\nNo sufficiently supported insight was identified."}\n\n## Source register\n\n${documents.map(doc => `- ${doc.company}, ${doc.year}: ${doc.filename}`).join("\n")}\n\n## Methodology and review record\n\nThe pipeline extracted text from uploaded PDFs, removed common boilerplate and duplicate passages, detected numeric claims, flagged inconsistent figures, synthesized themes, and required human resolution of material exceptions.\n\n${decisions.length ? decisions.map(x => `- **${x.title}** — ${x.status}${x.decision ? ` (${JSON.parse(x.decision).note || "decision recorded"})` : ""}`).join("\n") : "- No manual review items were triggered."}\n\n---\n*Axon Research OS proof of concept. Validate material conclusions against the original filings before external use.*\n`;
}
