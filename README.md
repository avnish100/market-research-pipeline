# Axon Research OS

A full-stack proof of concept for human-in-the-loop automotive market research. It ingests annual-report PDFs, extracts and cleans evidence, validates numeric claims, identifies conflicts for review, produces cross-company analysis, and generates a source-linked Markdown report.

## Run locally

```bash
cp .env.example .env.local
npm install
npm run dev
```

Open http://localhost:3000.

### Optional LLM analysis (OpenAI or Gemini)

An API key is optional. Without one, Axon uses its deterministic extractive analyst. With a key, the analysis stage writes the insights with an LLM. Set one of these keys in `.env.local`:

| Provider | Key | Model variable (default) |
|---|---|---|
| Google Gemini | `GEMINI_API_KEY` | `GEMINI_MODEL` (`gemini-3.8-flash`) |
| OpenAI | `OPENAI_API_KEY` | `OPENAI_MODEL` (`gpt-5-mini`) |

If both keys are set, Gemini is used. To choose explicitly, set `LLM_PROVIDER=gemini`, `openai` or `none`. Gemini is called through Google's OpenAI-compatible endpoint. Each call has a time limit (`LLM_TIMEOUT_MS`, default 45 seconds). If a model is busy, too slow or returns nothing usable, Axon tries the backup models (`GEMINI_FALLBACK_MODELS` or `OPENAI_FALLBACK_MODELS`), then falls back to the deterministic analyst. The run page shows which one wrote the insights. Restart `npm run dev` after you change `.env.local`.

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

1. Create a research project.
2. Upload two or more automotive annual reports as PDF files.
3. Start the pipeline.
4. Review conflicting or low-confidence work items.
5. Generate and download the report.

All local state lives in `data/`. The database uses Node's built-in SQLite driver; uploads remain on disk and are never sent anywhere unless LLM analysis is enabled. When it is enabled, selected passages go to OpenAI or Google, depending on the provider.
