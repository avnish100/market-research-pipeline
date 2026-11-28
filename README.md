# Axon Research OS

A full-stack proof of concept for human-in-the-loop automotive market research. It ingests annual-report PDFs, extracts and cleans evidence, validates numeric claims, identifies conflicts for review, produces cross-company analysis, and generates a source-linked Markdown report.

## Run locally

```bash
cp .env.example .env.local
npm install
npm run dev
```

Open http://localhost:3000. `OPENAI_API_KEY` is optional: without it, Axon uses its deterministic extractive analyst; with it, the analysis stage uses the configured OpenAI model.

## Workflow

1. Create a research project.
2. Upload two or more automotive annual reports as PDF files.
3. Start the pipeline.
4. Review conflicting or low-confidence work items.
5. Generate and download the report.

All local state lives in `data/`. The database uses Node's built-in SQLite driver; uploads remain on disk and are never sent anywhere unless LLM analysis is enabled.
