# Market Research Workspace: Defect Fixes and Validation Upgrade Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Make the latest GitHub version (`b57e08d`, "feat : workflow") run on Windows, stop it from reporting unreviewed or wrong figures as validated, and connect its validation, analysis and planner to real data.

**Architecture:** Keep the existing Next.js + SQLite design. Fix defects at the shared function each caller routes through (`lib/pipeline.ts`, `lib/research.ts`, `lib/db.ts`). Store both number extractors' output as claims with one KPI key and one normalised value, and compare per KPI. Record evidence gaps once in the run record and reuse them in the report and the planner.

**Tech Stack:** Next.js 16.4.6, React 19, TypeScript 5.9, `node:sqlite`, `node:test` + `tsx`, zod, pdf-parse, cheerio.

**Spec:** Part 1 of this document (findings and decisions). After approval this file is copied to `docs/superpowers/plans/2026-11-29-defect-fixes-and-validation.md`.

---

## Part 1: What I found and what I suggest

Local `master` is one commit behind GitHub. That commit already rebuilds the Lovable screens inside the Next app (survey, planner, evidence, insights, governance, studio, updates), using the Lovable app only as a visual reference (`DESIGN.md`). So no separate Lovable integration is needed; the partial `Frontend/` download can be ignored.

Evidence key: **[R]** reproduced by a read-only check, **[C]** from reading the code. Upstream tests, build and app have not been run yet (plan mode); Task 0 does that.

### A. Necessary (the app breaks or misleads)

| # | Defect | Evidence | Task |
|---|---|---|---|
| A1 | `npm run dev:all`, the README's start command, fails on Windows: `spawn EINVAL` (`scripts/dev-all.ts` spawns `npm.cmd` without a shell). Without it the worker never runs, so "Run now" in Monitoring queues jobs forever. | R | 1 |
| A2 | Overview ignores `?project=`. Every nav link passes it, but the page always loads the most recently updated project. With two projects you land on the wrong one. | R | 2 |
| A3 | "Approve all" picks the first listed value for every conflicting figure and records 0 s of review time. Arbitrary values then show as "Human-validated" and inflate "time saved". | C | 3 |
| A4 | Resolving the last open item always builds a report and marks the project complete, even if the pipeline never ran (possible via a monitor's "source changed" item). | C | 3 |
| A5 | A reviewer choosing "98.7 billion" is shown as "€98.7m"; a conflict on "Automotive revenues" or "EBITDA margin" overwrites the headline KPI. | R (mapping), C | 5-7 |
| A6 | Uploading a document after completion leaves the "Human-validated" badge on a report that has not seen it. | C | 4 |
| A7 | Report Studio prefers a saved draft forever. After a rerun or new review decisions it still shows, downloads and publishes the old text. The publish API also accepts a project whose pipeline never ran. | C | 4 |
| A8 | The visual report drops reviewer corrections on insights that cite a superseded passage (the Markdown report keeps them). | C | 7 |

### B. Recommended (the app does what it claims)

| # | Enhancement | Evidence | Task |
|---|---|---|---|
| B1 | Validate the figures the report shows. Today 25 of 154 known sample figures reach the conflict check; £ and $ amounts are skipped; tables are not read. Simulated result of the change: claims 34 → 81, JLR 1 → 12, exactly the 3 planted conflicts, no extras. | R | 5-7 |
| B2 | Balance analysis evidence across companies and state gaps. Today "Competitive position" is BMW-only and "Risks" finds nothing, silently. | R | 8 |
| B3 | Make the planner real. Today demand is hard-coded (85, 74, 63…), readiness is the same number for every topic, and survey results are never used (`surveyDemand` has no caller). | R | 9 |
| B4 | Small UI repairs: raw JSON in the governance table, buttons that hang or fail silently on errors, duplicate KPI row and inert tabs. | C | 3, 10 |

### C. Worth doing later (separate plans, each needs a short design)

- **Evidence Hub sources never reach the pipeline [R].** URLs, CSV, XLSX and TXT are stored and "approved" but only PDFs in `documents` are analysed. Needs a decision on how non-company sources appear in a company comparison.
- URL fetch guard gaps (security review, Medium, confidence 7/10): an AAAA record of `::ffff:127.0.0.1` passes `blockedAddress` (`lib/research.ts:34-41`), so anyone who can reach the app can make it fetch loopback or internal HTTP services and read back the page `<title>`/`<h1>` plus an HTTP-status oracle (the body is stored, not returned). Also: unpinned second DNS lookup (rebinding), 100.64.0.0/10 and other reserved ranges unblocked. Fix: map IPv4-mapped addresses to IPv4 and classify with `net.BlockList`, strip brackets before lookup, pin the checked IP via an undici `Agent` `connect.lookup`, return a generic error.
- Public survey endpoint: no answer validation or size limit; a survey id works as well as its token.
- Worker: jobs left "running" after a crash are never retried. No lock against two pipeline runs at once.
- Studio preview shows Markdown tables as raw text.

### My calls (say if you disagree)
- **Approve all** will skip conflicting figures and leave them for an explicit choice. This changes your teammate's feature; the alternative is keeping it and accepting A3.
- A theme with no evidence blocks delivery until a reviewer accepts the gap; a partial gap is only a caveat.
- Work happens on a new local branch with one commit per task. Nothing is pushed.
- `Frontend/` stays on disk, untouched, and is added to `.gitignore`.

---

## Global Constraints

- Node 22.5 or later (uses `node:sqlite`); developed on Windows 11, Node 24.14.1. Scripts must run on Windows and macOS.
- No new dependencies.
- Tests: `node:test` through `npm test`; a single file with `node --test --import tsx tests/<name>.test.ts`. Each test file sets `AXON_DATA_DIR` to a temp folder before importing `lib/db`.
- TDD: write the test, see it fail, then implement.
- `value` and `unit` on a claim stay exactly as printed in the source (`98.7`, `billion`); comparisons use `base_value`.
- New code: explicit types on exports, no `any`, no mutation of inputs, no `console.log`.
- Do not change `samples/` or `scripts/sample-data.ts`.

## Review Focus

1. A KPI whose passage was marked as noise: no claim is stored, and the report must still show the figure as "extracted" (test in Task 6).
2. A database created before this change, holding resolved conflicts without `kpi` or `base_value`: the app starts and those conflicts reopen instead of crashing (test in Task 7).
3. A single-company project: no "missing companies" gap, only empty themes are reported (test in Task 8).
4. Negative values: a margin of −2.5 against 2.5 is a conflict, not a match (test in Task 7).
5. `?project=` naming a project that no longer exists: Overview falls back to the first project with no error (check in Task 2).

---

### Task 0: Sync with GitHub and record a baseline

**Files:** Modify `.gitignore`.

- [ ] **Step 1:** `git pull --ff-only` (clean fast-forward; nothing upstream touches `Frontend/`), then `npm install`.
- [ ] **Step 2:** `git switch -c fix/validation-and-workflow`.
- [ ] **Step 3:** Run `npm test`, `npm run typecheck`, `npm run build`. Record pass/fail counts. If anything fails before any edit, stop and report it.
- [ ] **Step 4:** Add `.DS_Store` and `Frontend/` to `.gitignore`; `git rm --cached .DS_Store`.
- [ ] **Step 5:** Commit: `chore: ignore OS files and local frontend download`.

### Task 1: `dev:all` starts on Windows (A1)

**Files:** Modify `scripts/dev-all.ts`.

- [ ] **Step 1:** Run `npm run dev:all`. Expected today: `Error: spawn EINVAL`.
- [ ] **Step 2:** Replace both spawns with `spawn("npm run dev", { stdio: "inherit", shell: true })` and `spawn("npm run worker", …)` (one command string, no args array, no `npm.cmd` branch). When either child exits, kill the other and exit with its code.
- [ ] **Step 3:** Run `npm run dev:all`. Expected: `Research worker ready (worker-…)` and Next's `Ready` line; Ctrl+C stops both.
- [ ] **Step 4:** Commit: `fix: start web and worker on Windows`.

### Task 2: Overview keeps the selected project (A2)

**Files:** Modify `app/page.tsx`, `app/evidence/page.tsx`.

- [ ] **Step 1:** In `load`, pick `data.projects.find(p => p.id === new URLSearchParams(window.location.search).get("project")) ?? data.projects[0]`.
- [ ] **Step 2:** In `loadProject`, after success, `window.history.replaceState(null, "", `/?project=${id}${window.location.hash}`)`.
- [ ] **Step 3:** On first load, if `window.location.hash === "#upload"`, open the upload modal. Change the Evidence page's "Upload PDF" link to `/?project=<id>#upload`.
- [ ] **Step 4:** Verify in the browser with two projects: open `/planner?project=<older>`, click Overview: the older project is shown. Open `/?project=not-a-real-id`: first project, no error banner. Evidence → "Upload PDF" opens the modal.
- [ ] **Step 5:** Commit: `fix: overview honours the project in the URL`.

### Task 3: Review integrity (A3, A4, B4)

**Files:** Modify `lib/pipeline.ts`, `app/api/projects/[id]/reviews/approve-all/route.ts`, `app/page.tsx`, `app/governance/page.tsx`. Create `lib/review-text.ts`. Test: `tests/pipeline.test.ts`.

**Interfaces — Produces:**
- `approveAllWorkItems(projectId: string, note?: string): Promise<{ approved: number; remaining: number }>`
- `lib/review-text.ts`: `resolutionText(item: Pick<WorkItem, "status" | "payload" | "decision">): string` (moved from `app/page.tsx`, same output).

- [ ] **Step 1: Failing tests** in `tests/pipeline.test.ts`:
  - `approve all leaves conflicting figures for an explicit choice`: two documents, one containing `Group revenue reached EUR 120.5 billion … group revenue reached EUR 98.7 billion`. After `runPipeline` and `approveAllWorkItems`: `remaining === 1`; project `status === "review"`; the `metric_conflict` item is `open`; every approved item's decision has `batch === true` and no `durationSeconds` or `selectedClaimId`; `metrics.reviewMs === null`.
  - `resolving an item on a project that never ran does not create a report`: create a project, insert one open `source_update` work item with `execute`, call `resolveWorkItem(…, { action: "approve" })`: `status === "draft"`, `report === null`.
  - Update the existing `approve all resolves the queue…` test to read `approved` from the returned object.
- [ ] **Step 2:** Run `node --test --import tsx tests/pipeline.test.ts`. Expected: the two new tests fail.
- [ ] **Step 3:** Implement. `approveAllWorkItems` approves only open items whose `type !== "metric_conflict"`; throws `There are no open review items that can be approved in bulk.` when none qualify. Both it and `resolveWorkItem` call `finalizeProject` only when no item is open **and** the project status is `review`.
- [ ] **Step 4:** Route returns `{ approved, remaining, project }`. Overview confirm text: `Approve N review items? M conflicting figures need a value chosen and will stay open.` Governance page uses `p.workItems` (already parsed) and `resolutionText(item)` in the Decision column.
- [ ] **Step 5:** Run the test file. Expected: all pass. Commit: `fix: batch approval no longer picks conflict values`.

### Task 4: Stale reports and drafts (A6, A7)

**Files:** Modify `lib/types.ts`, `lib/db.ts`, `lib/research.ts`, `lib/report-data.ts`, `app/api/reports/draft/route.ts`, `app/studio/page.tsx`, `app/components/module-clients.tsx`, `app/projects/[id]/report/page.tsx`, `app/page.tsx`. Test: `tests/research.test.ts`, `tests/report-data.test.ts`.

**Interfaces — Produces:**
- `ProjectDetail.stale: boolean` — true when a report exists and any document's `created_at` is later than the report's.
- `ReportData.stale: boolean`; `humanValidated` additionally requires `!stale`.
- `lib/research.ts`: `currentDraft(projectId: string): { content: string; outdatedDraft: boolean } | null` (the newer of `report_drafts` and `reports`); `saveDraft(projectId: string, content: string): void`; `publishSnapshot(projectId: string, content: string): number` (returns the version).

- [ ] **Step 1: Failing tests**
  - `tests/report-data.test.ts`: after the sample project is complete, `addDocument` one more → `getProject().stale === true` and `buildReportData().humanValidated === false`.
  - `tests/research.test.ts`: `publishSnapshot` on a draft project rejects with `/Run the pipeline and resolve every review item before publishing/`; on a completed project returns `1`, then `2`. `currentDraft`: save a draft, then rerun the pipeline → returns the report's content with `outdatedDraft === true`.
- [ ] **Step 2:** Run both files; the new tests fail.
- [ ] **Step 3:** Implement. `publishSnapshot` requires status `complete`, no open items and `!stale`. The route's GET and POST call the three functions and map a gate failure to 409.
- [ ] **Step 4:** UI: Studio page uses `currentDraft`; when `outdatedDraft`, show `The report was regenerated after your last saved draft. Showing the new report.` Report page and Overview show `Sources were added after this report was generated. Rerun the pipeline to include them.` when stale.
- [ ] **Step 5:** Run both files; all pass. Commit: `fix: flag stale reports and outdated drafts`.

### Task 5: Claim extraction reads currencies, scale and sign (B1)

**Files:** Modify `lib/text.ts`. Test: `tests/text.test.ts`.

**Interfaces — Produces:**
```ts
export type ClaimKind = "money" | "%" | "units";
export type NumericClaim = { metric: string; value: number; unit: string; currency: "€" | "£" | "$" | null; kind: ClaimKind; baseValue: number };
export function isTabular(sentence: string): boolean; // > 25% of tokens contain a digit
```
`baseValue`: money in millions (`billion`/`bn` × 1000), otherwise equal to `value`.

- [ ] **Step 1: Failing test** `reads currency, scale, decimal commas and signs`:
  - `Revenue reached £31,140 million in the year.` → one claim `{ value: 31140, unit: "million", currency: "£", kind: "money", baseValue: 31140 }`
  - `Revenue reached $31,140 million.` → `currency: "$"`
  - `Revenue was EUR 5,2 billion.` → `value: 5.2, currency: "€", baseValue: 5200`
  - `Operating margin reached -2.5% last year.` → exactly one claim, `value: -2.5`, `metric: "Operating margin"`
  - `Revenue reached EUR 153.2 billion and adjusted margin was 12.6%.` → `value: 153.2, unit: "billion", baseValue: 153200` and `value: 12.6, kind: "%"`
  - `isTabular("Consolidated Revenue (€ million) 69,865 67,240 +3.9% Operating Profit 6,280 6,050") === true`; `isTabular("Fully electric deliveries grew by 24.3% to 375,780 units.") === false`
- [ ] **Step 2:** Run `node --test --import tsx tests/text.test.ts`; fails.
- [ ] **Step 3:** Implement in `extractNumericClaims`: optional currency group `€ | £ | $ | EUR | GBP | USD`; optional leading `-` or `−`; a number of the form `\d+,\d{1,2}` is a decimal comma, other commas are thousands separators; skip a second-pattern match that ends at the same offset as a first-pattern match.
- [ ] **Step 4:** Run the file; all pass, including the existing `153.2 billion` assertion. Commit: `feat: claims carry currency and a normalised value`.

### Task 6: Claims carry a KPI key; report KPIs become claims (B1)

**Files:** Modify `lib/kpis.ts`, `lib/db.ts`, `lib/pipeline.ts`. Test: `tests/report-data.test.ts`, `tests/samples.test.ts`.

**Interfaces — Consumes:** `NumericClaim` (Task 5). **Produces:**
- `kpiForMetric(label: string, kind: ClaimKind): Exclude<KpiKey, "bev_share"> | null`
- `claims` columns `kpi TEXT`, `currency TEXT`, `base_value REAL` (added with the existing `ALTER TABLE … ADD COLUMN` loop in `lib/db.ts`).
- `validate(projectId: string, documents: SourceDocument[])`.

Rule for `kpiForMetric`: lower-case the label, drop neutral words (`a an the to in with and while corresponding group consolidated total adjusted reported overall full-year annual`); the remainder must be exactly a KPI term; `automotive` is also allowed in front of margin and deliveries terms only; the claim's kind must equal the KPI's unit.

- [ ] **Step 1: Failing tests**
  - Replace the `kpiForMetric` assertion in `tests/report-data.test.ts` with this table (label, kind → result): `Group revenues`, money → `revenue`; `with consolidated revenues`, money → `revenue`; `Adjusted Group EBIT`, money → `ebit`; `Operating profit`, money → `ebit`; `Profit after tax`, money → `net_profit`; `Automotive EBIT margin`, % → `operating_margin`; `with an adjusted return on sales`, % → `operating_margin`; `Battery-electric passenger car deliveries`, units → `bev_deliveries`; and → `null` for `Revenue growth` (%), `Automotive revenues` (money), `Automotive segment revenues` (money), `EBITDA margin` (%), `yielding an EBT margin` (%), `Ducati motorcycle deliveries` (units), `The core BMW brand achieved record deliveries` (units).
  - `tests/samples.test.ts`, inside the pipeline test after `runPipeline`: for every sample document, each non-derived key returned by `extractKpis(text)` has a `claims` row with that `kpi`, company and year; JLR has at least 8 claims; some claim has `currency === "£"`.
  - Review Focus 1, in `tests/pipeline.test.ts`: a document whose only revenue row sits in a passage containing `forward-looking statements` → no `revenue` claim is stored, and `buildReportData` still returns that cell with `status: "extracted"`.
- [ ] **Step 2:** Run the three files; new assertions fail.
- [ ] **Step 3:** Implement. `validate` stores prose claims with `kpi`, `currency`, `base_value`; then for each document, each non-derived `extractKpis(raw_text)` result becomes a claim (`metric` = its definition; `unit` = `million`, `%` or `units`) attached to the non-noise evidence row of that document whose content includes `normalizeText(kpi.quote)`. No such row → no claim.
- [ ] **Step 4:** Run the three files; all pass. Commit: `feat: store report KPIs as claims with a KPI key`.

### Task 7: Conflicts per KPI; decisions land on the right KPI (A5, A8, B1)

**Files:** Modify `lib/pipeline.ts`, `lib/report-data.ts`, `lib/report.ts`, `lib/review-text.ts`, `app/projects/[id]/report/page.tsx`. Test: `tests/pipeline.test.ts`, `tests/carryover.test.ts`, `tests/samples.test.ts`, `tests/report-data.test.ts`.

**Interfaces — Consumes:** claim columns from Task 6. **Produces:**
- Conflict payload `{ kpi?: string; options: Claim[]; values: number[] }`; `Claim` gains `kpi`, `currency`, `base_value`; `values` are base values.
- `lib/review-text.ts`: `supersededNotes(items: Array<Pick<WorkItem, "type" | "status" | "payload" | "decision">>): Map<string, string>` (evidence id → correction text, same wording `lib/report.ts` uses today).
- `ReportData.themes[].insights[].corrections: string[]`.

- [ ] **Step 1: Failing tests**
  - `tests/samples.test.ts`: still exactly 3 `metric_conflict` items; each has `payload.kpi` (`revenue`, `ebit`, `bev_deliveries`).
  - `tests/pipeline.test.ts`:
    - `a billion figure chosen on review is shown in millions`: text from the existing "Conflict test"; approve the `98.7` option → `buildReportData` revenue 2024 cell is `{ status: "validated", value: 98700 }`.
    - `a sub-metric does not conflict with the headline KPI`: `Group revenue reached EUR 120.5 billion.` and `Automotive revenues reached EUR 98.7 billion.` → no `metric_conflict` item.
    - `scale and wording differences are still conflicts`: `Revenue was €120.0 billion … revenues were €98,000 million` → one conflict with `values` `[98000, 120000]`.
    - `a prose figure that contradicts the KPI table is flagged`: a table row `Group Revenues (€ million) 152,180 146,250` plus `group revenues were €134,600 million` → one conflict offering both values.
    - Review Focus 4: `Operating margin was -2.5%` and `operating margin was 2.5%` → one conflict.
  - `tests/carryover.test.ts`: after the third value is added, the open item has 3 options. Review Focus 2: insert a resolved `metric_conflict` item whose payload options have no `kpi` or `base_value`, run the pipeline → no throw, and the conflict is `open`.
  - `tests/report-data.test.ts`: `supersededNotes` on one approved item with a selected and a rejected option returns a map with the rejected option's `evidence_id` only, text matching `/reviewer-validated value is/`.
- [ ] **Step 2:** Run the four files; new tests fail.
- [ ] **Step 3:** Implement `findConflicts`. KPI path: group claims with a `kpi` by company, year, KPI; when `(max − min) / max(|max|, |min|, 1) > 0.025` over distinct base values, insert one item with one option per distinct base value, priority `high` above 0.1. Other claims: the existing pairwise check, comparing `base_value` within the same kind and, when both have one, the same currency. Signature for KPI items: `[company, year, "kpi", key, values]`. `carryOver` matches the earlier choice by `base_value ?? value`.
- [ ] **Step 4:** Implement the report side. `report-data.ts` keys decisions by `payload.kpi` (delete the `kpiForMetric` call there), uses `chosen.base_value ?? chosen.value` as the cell value, and fills `corrections` from `supersededNotes(project.workItems)`. `report.ts` uses `supersededNotes` in place of its local loop. The report page renders each correction under the insight as `Reviewer correction: …`.
- [ ] **Step 5:** Run `npm test`; all pass. Commit: `feat: compare figures per KPI and apply decisions by KPI key`.

### Task 8: Balanced evidence and stated gaps (B2)

**Files:** Modify `lib/themes.ts`, `lib/pipeline.ts`, `lib/types.ts`, `lib/metrics.ts`, `lib/report-data.ts`, `lib/report.ts`, `app/run-metrics.tsx`. Create `tests/themes.test.ts`. Test also: `tests/report-data.test.ts`.

**Interfaces — Consumes:** `isTabular` (Task 5). **Produces:**
```ts
export type ThemeGap = { theme: string; missing: string[]; empty: boolean };
export function rankByCompany<T extends { content: string; company: string }>(rows: T[], keywords: string[]): Map<string, T[]>; // best first; companies ordered by their best score
export function roundRobin<T>(ranked: Map<string, T[]>, limit?: number): T[]; // default 6
export function themeGaps(rankedByTheme: Record<string, Map<string, unknown[]>>, companies: string[]): ThemeGap[]; // only themes with something missing
```
`RunRecord.gaps?: ThemeGap[]`; `RunMetrics.gaps: ThemeGap[]`.

- [ ] **Step 1: Failing tests** in `tests/themes.test.ts`:
  - `roundRobin` over A (5 matches), B (1), C (1) with limit 6 → first three picks are one each from A, B, C; 6 picks in total; none repeated.
  - `themeGaps` → `{ theme: "Risks", missing: ["A","B","C"], empty: true }` when nothing matches; a theme matched by A only → `missing: ["B","C"], empty: false`; a fully covered theme is absent.
  - Review Focus 3: with `companies = ["A"]` and A matching → no gap for that theme.
  - Pipeline run with one company dominating every theme → every offline insight's evidence spans more than one company where another company has a match; no insight body satisfies `isTabular`.
  - In `tests/report-data.test.ts` (sample project): `metrics.gaps` contains `{ theme: "Risks", empty: true }` and `{ theme: "Segments", missing: ["Audi", "JLR"], empty: false }`; caveats match `/No evidence was found for Risks/` and `/Segments has no supporting passages for Audi, JLR/`; a `coverage` work item titled `No evidence found for: Risks` exists; change the expected review statuses to `["approved","approved","approved","rejected"]`.
- [ ] **Step 2:** Run both files; new tests fail.
- [ ] **Step 3:** Implement `analyze`: `ranked[theme] = rankByCompany(evidence, keywords)`, `selected[theme] = roundRobin(ranked[theme])`, save `themeGaps(ranked, companies)` in the run record. Gaps come from all matches, not only the six picked.
- [ ] **Step 4:** Implement `deterministicAnalyze`: for each of the first 4 companies in the ranking, take the first sentence in that company's ranked passages that contains a theme keyword and is not tabular, with `-- n of m --` page markers removed. Title and `evidence_ids` name only the companies quoted. If no sentence qualifies, keep today's behaviour.
- [ ] **Step 5:** `createCoverageReview` adds one medium `coverage` item when any gap is `empty`. Caveats, the Markdown methodology section and the run-metrics card each get the gap lines.
- [ ] **Step 6:** Run `npm test`; all pass. Commit: `feat: balance evidence across companies and report gaps`.

### Task 9: Planner uses real coverage and survey demand (B3)

**Files:** Modify `lib/research.ts`, `app/components/module-clients.tsx`. Test: `tests/research.test.ts`.

**Interfaces — Consumes:** `RunRecord.gaps`, `THEMES`, `themeFor` (`lib/themes.ts`), `surveyDemand` (existing). **Produces:** `generatePlan(projectId: string): void` with:
- one topic per `THEMES` entry (7);
- `readiness` = share of the project's companies with evidence for the theme, 0–100, and 0 before any run;
- `demand` = for the project's most recent survey that has responses, the highest `count / total × 100` among options that `themeFor(option)` maps to the theme; 0 when there is no survey data;
- one requirement per topic, `Evidence from every company`, status `available` | `limited` | `missing`;
- one collection task per topic that is not fully covered: `Collect <theme> evidence for <companies>`.

- [ ] **Step 1: Failing tests**: update the existing plan test to expect 7 topics. Add `plan readiness and demand come from the run and the survey`: two companies where only one has risk wording → Risks `readiness === 50`, its task title names the other company; a published survey with a `multiple` question (options `Risks`, `Financial performance`) and responses 2 × Risks, 1 × Financial performance out of 2 → Risks `demand === 100`, Financial performance `demand === 50`, other topics `0`.
- [ ] **Step 2:** Run `node --test --import tsx tests/research.test.ts`; fails.
- [ ] **Step 3:** Implement. In `PlannerWorkspace`, when every topic's demand is 0, show `No demand data yet. Publish a survey to rank topics.`
- [ ] **Step 4:** Run the file; all pass. Commit: `feat: plan readiness and demand from real data`.

### Task 10: Small interface repairs (B4)

**Files:** Modify `app/components/module-clients.tsx`, `app/page.tsx`.

- [ ] **Step 1:** In `module-clients.tsx`, wrap `publish`, `importResponses`, `approve`, `generate`, monitor `create` and `run` in `try/catch/finally` that sets the component's existing error or message state and always clears `busy`.
- [ ] **Step 2:** Remove the two inert tab labels (`Response intelligence`, `Topic demand`) from the survey screen. On Overview, delete the second, duplicate KPI row (`section.metrics`) and move its `% noise removed` detail onto the "Research records" tile.
- [ ] **Step 3:** Verify in the browser: stop the server mid-action → an error message appears and the button re-enables; Overview shows one KPI row.
- [ ] **Step 4:** Commit: `fix: surface errors in workspace actions and remove duplicate tiles`.

### Task 11: Whole-change verification

- [ ] **Step 1:** `npm test`, `npm run typecheck`, `npm run build`: all pass; compare counts with Task 0.
- [ ] **Step 2:** With `AXON_DATA_DIR` pointing at a scratch folder: `npm run seed:demo`, `npm run dev:all`. In the browser: run the pipeline; expect 3 conflicts plus `No evidence found for: Risks`; "Approve all" leaves the 3 conflicts open; resolve them; the visual report shows validated cells, JLR rows, gap caveats; Studio publishes snapshot v1; the planner shows 7 topics with differing readiness.
- [ ] **Step 3:** Update `README.md`: how figures are validated, what "Approve all" does, the gap caveats.
- [ ] **Step 4:** Code-review pass on the branch diff; fix anything high severity. Commit. Report results; do not push.

## Not covered by this plan
- Everything in section C.
- A prior-year figure quoted in prose can still raise a false alarm.
- KPI phrasings and label rules remain tuned to the sample reports; real filings need more.
- Offline insights stay extractive; section headings can still be glued to a sentence.
