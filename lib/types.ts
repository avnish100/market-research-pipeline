import type { ThemeGap } from "./themes";

export type Stage = "collect" | "clean" | "validate" | "analyze" | "structure" | "deliver";

export type Project = {
  id: string;
  name: string;
  objective: string;
  geography: string;
  status: "draft" | "running" | "review" | "complete" | "failed";
  stage: Stage;
  progress: number;
  analyst?: string | null;
  baseline_minutes?: number | null;
  created_at: string;
  updated_at: string;
};

export type Document = {
  id: string;
  project_id: string;
  company: string;
  year: number;
  filename: string;
  pages: number;
  characters: number;
  created_at: string;
};

export type WorkItem = {
  id: string;
  project_id: string;
  type: string;
  title: string;
  description: string;
  priority: "high" | "medium" | "low";
  status: "open" | "approved" | "rejected";
  payload: Record<string, unknown>;
  decision: Record<string, unknown> | null;
  created_at: string;
};

export type Insight = {
  id: string;
  project_id: string;
  category: string;
  title: string;
  body: string;
  confidence: number;
  evidence_ids: string[];
};

/** What the pipeline records while it runs (stored as JSON in projects.run_metrics). */
export type RunRecord = {
  stages: Partial<Record<Stage, { startedAt: string; endedAt?: string }>>;
  /** Research themes that some or all companies have no supporting passage for. */
  gaps?: ThemeGap[];
  events?: Array<{ id: string; at: string; stage: Stage; kind: "start" | "progress" | "success" | "warning" | "human"; message: string }>;
  analyst?: "llm" | "offline";
  droppedInsights?: number;
  removedCitations?: number;
};

export type RunMetrics = {
  recorded: boolean;
  stages: Array<{ stage: Stage; label: string; startedAt: string | null; endedAt: string | null; ms: number | null }>;
  pipelineMs: number | null;
  documents: number; passages: number; claims: number; conflicts: number;
  approved: number; rejected: number; open: number; carriedOver: number;
  reviewMs: number | null; untimedDecisions: number;
  insights: number; traceableInsights: number;
  analystKind: "llm" | "offline" | null; analyst: string | null;
  droppedInsights: number | null; removedCitations: number | null;
  events: NonNullable<RunRecord["events"]>;
  gaps: ThemeGap[];
  baselineMinutes: number | null; savedMs: number | null;
};

export type ProjectDetail = Project & {
  metrics: RunMetrics;
  documents: Document[];
  workItems: WorkItem[];
  insights: Insight[];
  report: { content: string; created_at: string } | null;
  /** True when a document was added after the report was generated, so the report does not include it. */
  stale: boolean;
  stats: { evidence: number; cleanEvidence: number; numericClaims: number; openReviews: number; surveys: number; topics: number; sources: number; publications: number; monitors: number };
};
