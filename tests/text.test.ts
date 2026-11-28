import test from "node:test";
import assert from "node:assert/strict";
import { detectReportYear, extractNumericClaims, isNoise, normalizeText, similarity, splitEvidence } from "../lib/text";

test("reads the reporting year from the report cover, then the filename", () => {
  assert.deepEqual(detectReportYear("SYNTHETIC HACKATHON DATASET • FISCAL YEAR 2025\nBMW Group Annual Report"), { year: 2025, source: "text" });
  assert.deepEqual(detectReportYear("SYNTHETIC HACKATHON DATASET • FISCAL YEAR 2024/25\nJLR Annual Report"), { year: 2025, source: "text" });
  assert.deepEqual(detectReportYear("Annual report for FY 2023–24 of the group"), { year: 2024, source: "text" });
  assert.deepEqual(detectReportYear("No year on this cover page.", "Audi_Group_Synthetic_Annual_Report_2025.pdf"), { year: 2025, source: "filename" });
  assert.equal(detectReportYear("No year on this cover page.", "report.pdf"), null);
  // Prior-year table columns far below the cover must not override the reporting year.
  assert.equal(detectReportYear(`FISCAL YEAR 2025 ${"Narrative text. ".repeat(60)} Key figures FY 2024 – FY 2025`)?.year, 2025);
});

test("normalizes and chunks extracted report text", () => {
  const text = "Revenue in-\ncreased significantly.  Adjusted margin was 12.6%. ".repeat(30);
  assert.match(normalizeText(text), /increased/);
  const chunks = splitEvidence(text);
  assert.ok(chunks.length > 1);
  assert.ok(chunks.every(chunk => chunk.length <= 900));
});

test("detects boilerplate and numeric claims", () => {
  assert.equal(isNoise("This document may contain forward-looking statements and all rights reserved."), true);
  const claims = extractNumericClaims("Adjusted return on sales was 12.6%. Revenue reached EUR 153.2 billion.");
  assert.ok(claims.some(claim => claim.value === 12.6 && claim.unit === "%"));
  assert.ok(claims.some(claim => claim.value === 153.2 && claim.unit === "billion"));
});

test("compares related metric labels", () => {
  assert.ok(similarity("adjusted return on sales cars", "cars adjusted return on sales") > 0.8);
  assert.ok(similarity("revenue", "battery production capacity") < 0.2);
});
