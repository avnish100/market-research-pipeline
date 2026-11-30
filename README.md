# Market Research Workspace

A local-first research operations application with human-in-the-loop controls. It turns research demand into a plan, collects files and public webpages, validates evidence, runs traceable analysis, routes exceptions to reviewers, publishes versioned reports, and monitors sources for change. Automotive annual reports remain the bundled proof-of-concept dataset, but the workspace and planning model are general-purpose.

## Run locally

```bash
cp .env.example .env.local
npm install
npm run dev:all
```

Open http://localhost:3000.

`dev:all` starts both the website and the durable background worker used by Living Updates. Use `npm run dev` when you only need the interactive website, or `npm run worker` to run the worker separately.

## Research workspaces

| Workspace | What it does |
|---|---|
| Overview | Runs the extraction, cleaning, validation, analysis, review and delivery pipeline with live operational events |
| Survey Intelligence | Builds multi-question surveys, publishes anonymous response links, and imports CSV/XLSX responses |
| Research Planner | Creates demand topics, readiness scores, evidence requirements and acceptance-tested collection tasks |
| Evidence Hub | Versions PDF, CSV, XLSX, TXT and public-web evidence, continuously scores source health, and tracks unresolved knowledge gaps |
| Insight Discovery | Presents evidence-backed findings and coverage gaps |
| Report Studio | Edits and previews Markdown, blocks publication on open reviews, and creates immutable snapshots |
| Living Updates | Schedules URL checks; changed sources become new versions and human review items |
| Governance & Audit | Shows review decisions, agent activity, publication records and other auditable events |

The control model is deliberate: agents may draft, extract, compare and recommend, but they never approve their own work. Material conflicts, changed sources and publication gates stay with a person. **Approve all** in the Overview review queue approves every item that needs no choice in one batch. Conflicting figures always stay open: approving one means choosing a value, which a batch cannot do for you. Batch decisions are recorded as untimed, so they never count as zero review time.

### How figures are validated

Two readers feed the conflict check. Figures stated in prose ("Group revenues reached €152,180 million") are read with their currency (€, £, $), scale and sign; figures in each report's own KPI table are read by the KPI dictionary, which also fills the visual report. Every claim that reports a headline KPI (revenue, EBIT, operating margin, net profit, deliveries, BEV deliveries) is tagged with it, and all statements of one KPI for one company and year are compared on a normalised value (money in millions). Any spread above 2.5% becomes a review item listing every stated value, so "€120.0 billion" and "€98,000 million" conflict, while a sub-metric such as automotive revenues or EBITDA margin never overrides the headline figure. Adjusted and reported figures are treated as different measures: a statement is compared with the report's headline figure only when both are the same variant. The reviewer's choice is what the report shows.

### Evidence coverage

Analysis takes evidence for each research theme company by company, so one company with more text cannot crowd out the others. Themes with no evidence, overall or for some companies, appear as report caveats and in the run metrics; a theme with no evidence at all raises a review item before delivery. The Research Planner uses the same coverage for readiness, and survey responses for demand.

### Continuous evidence health (OpenAI Decisions API)

The Evidence Hub maintains a persistent scorecard for every source and a knowledge-gap register for the project. With `OPENAI_API_KEY` set, it sends bounded score questions to `POST /v1/decisions` using `gpt-6-luna`: source quality, relevance to the project objective, and usable completeness. Freshness, approval status, provenance, source diversity, company/theme coverage, and methodological requirements are checked deterministically. The UI shows each dimension, the Decisions confidence, the scoring method, and every open gap.

Scoring runs after source ingestion, approval, detected source changes and pipeline completion; the background worker also performs a daily check. **Rescore now** runs it immediately. If Decisions is unavailable or no OpenAI key is configured, the workspace completes the assessment with an explicitly labelled deterministic fallback. `OPENAI_DECISIONS_MODEL` defaults to `gpt-6-luna`.

### Optional LLM analysis (OpenAI or Gemini)

An API key is optional. Without one, the workspace uses its deterministic extractive analyst. With a key, the analysis stage writes the insights with an LLM. Set one of these keys in `.env.local`:

| Provider | Key | Model variable (default) |
|---|---|---|
| Google Gemini | `GEMINI_API_KEY` | `GEMINI_MODEL` (`gemini-3.8-flash`) |
| OpenAI | `OPENAI_API_KEY` | `OPENAI_MODEL` (`gpt-5-mini`) |

If both keys are set, Gemini is used. To choose explicitly, set `LLM_PROVIDER=gemini`, `openai` or `none`. Gemini is called through Google's OpenAI-compatible endpoint. Each call has a time limit (`LLM_TIMEOUT_MS`, default 45 seconds). If a model is busy, too slow or returns nothing usable, the workspace tries the backup models (`GEMINI_FALLBACK_MODELS` or `OPENAI_FALLBACK_MODELS`), then falls back to the deterministic analyst. The run page shows which one wrote the insights. Restart `npm run dev` after you change `.env.local`.

## Sample data

`samples/reports/` holds synthetic annual reports for BMW, Audi, Mercedes-Benz and JLR, one each for FY2024 and FY2025. `samples/ground-truth.json` lists every key figure in those reports, plus three deliberately planted conflicts: the same metric stated twice with different values. The planted conflicts make the review queue fill up in the demo.

```bash
npm run seed:demo          # adds a demo project with all 8 reports, then press "Start pipeline" in the app
npm run samples:generate   # re-renders the FY2024 PDFs and the ground truth from scripts/sample-data.ts
```

On upload, the reporting year is read from the report's cover page. A year that contradicts the report is rejected, and a blank year is filled in automatically.

## Visual report

When a project is complete, **Open visual report** shows the deliverable:
- KPI cards
- a company × metric × year comparison table, with reviewer-validated figures marked ✓
- revenue growth and BEV share charts
- insights grouped by theme, with source chips such as "BMW AR 2025 · p.1"
- comparability caveats
- the review record

**Download PDF** opens the browser's print dialog, laid out for A4 (choose "Save as PDF"). The Markdown export is still available.

## Run metrics

The run page records how long each stage took, how long review windows were open, what was found and approved, and how many insights link to real evidence. Enter a manual baseline (minutes to produce the same comparison by hand) to see **time saved = baseline − pipeline time − reviewer time**. The same figures appear in the report's methodology section.

## Workflow

1. Define the research objective and, optionally, collect demand through a survey.
2. Generate a research plan and inspect missing evidence requirements.
3. Add annual-report PDFs, tabular research files, text files or public URLs.
4. Approve sources, then run the evidence and analysis pipeline.
5. Review conflicting, low-confidence or newly changed work items—or use **Approve all** for a conscious batch decision.
6. Edit the Markdown in Report Studio, publish a snapshot, and export Markdown or the print-ready visual report.
7. Add URL monitors to keep the evidence base current.

### Pipeline workers

| Stage | Worker | Type | What it produces |
|---|---|---|---|
| Collect | Ingestion worker | Deterministic | Page-aware evidence passages extracted from PDFs |
| Clean | Evidence cleaner | Deterministic | Normalized, deduplicated evidence without common boilerplate |
| Validate | Claims validator | Deterministic | Standardized KPI claims and conflict review items |
| Analyse | Market analyst | LLM with deterministic fallback | Evidence-linked findings across financials, electrification, segments, demand, risks and opportunities |
| Control | Evidence health controller | OpenAI Decisions with deterministic fallback | Source rubric scores, confidence, completeness and persistent knowledge gaps |
| Review | Review coordinator | Human checkpoint | Approved, rejected or selected values with an audit rationale |
| Deliver | Report composer | Deterministic | Visual and Markdown reports with sources, caveats and review history |

The pipeline orchestrator runs the workers in sequence, records their timings, tries configured backup analysis models when necessary, and pauses at the review stage whenever material exceptions remain. The market analyst can send selected evidence passages to the configured analysis model. The evidence health controller can send source excerpts and metadata to OpenAI Decisions when `OPENAI_API_KEY` is set; all deterministic ingestion, cleaning, validation and report composition remains local.

All local state lives in `data/`. The database uses Node's built-in SQLite driver; uploads remain on disk unless LLM analysis or Decisions-based evidence scoring is enabled. Analysis passages go to OpenAI or Google depending on the provider; evidence scoring excerpts go to OpenAI when `OPENAI_API_KEY` is set. URL ingestion blocks loopback, private and link-local addresses, follows at most three validated redirects, and limits fetched content to 5 MB.
