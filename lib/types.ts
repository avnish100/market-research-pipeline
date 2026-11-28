export type Stage = "collect" | "clean" | "validate" | "analyze" | "structure" | "deliver";

export type Project = {
  id: string;
  name: string;
  objective: string;
  geography: string;
  status: "draft" | "running" | "review" | "complete" | "failed";
  stage: Stage;
  progress: number;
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

export type ProjectDetail = Project & {
  documents: Document[];
  workItems: WorkItem[];
  insights: Insight[];
  report: { content: string; created_at: string } | null;
  stats: { evidence: number; cleanEvidence: number; numericClaims: number; openReviews: number };
};
