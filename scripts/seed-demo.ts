/**
 * Creates a fresh demo project and uploads all sample reports through the same ingest path as the UI.
 * The pipeline is not run, so the demo can start from "Start pipeline".
 *   npm run seed:demo
 */
import fs from "node:fs";
import path from "node:path";
import { createProject } from "../lib/db";
import { ingestPdf } from "../lib/ingest";

type GroundTruth = { documents: Array<{ file: string; company: string; year: number }> };

async function main() {
  const samples = path.resolve(import.meta.dirname, "..", "samples");
  const truth = JSON.parse(fs.readFileSync(path.join(samples, "ground-truth.json"), "utf8")) as GroundTruth;
  const project = createProject({
    name: "European Automotive Benchmark (demo)",
    objective: "Benchmark BMW, Audi, Mercedes-Benz and JLR on financial performance, electrification, regional demand, risks and opportunities across FY2024 and FY2025 using annual-report evidence.",
    geography: "Europe",
  });
  for (const doc of truth.documents) {
    const filename = path.basename(doc.file);
    // Year is left blank on purpose: it is read from each report's cover, exactly as a blank form upload would be.
    const stored = await ingestPdf({ projectId: project.id, buffer: fs.readFileSync(path.join(samples, doc.file)), filename, company: doc.company });
    if (stored.year !== doc.year) throw new Error(`${filename}: registered as ${stored.year}, ground truth says ${doc.year}`);
    console.log(`added ${stored.company} FY${stored.year} (${filename}, ${stored.pages} pages)`);
  }
  console.log(`\nCreated project "${project.name}" (${project.id}). Open http://localhost:3000 and select it.`);
}

main().catch(error => { console.error(error instanceof Error ? error.message : error); process.exit(1); });
