import test from "node:test";
import assert from "node:assert/strict";
import { detectReportYear, extractNumericClaims, isNoise, isTabular, normalizeText, similarity, splitEvidence } from "../lib/text";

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

test("reads currency, scale, decimal commas and signs", () => {
  const one = (text: string) => { const claims = extractNumericClaims(text); assert.equal(claims.length, 1, text); return claims[0]; };
  assert.deepEqual(one("Revenue reached £31,140 million in the year."), { metric: "Revenue", value: 31140, unit: "million", currency: "£", kind: "money", baseValue: 31140 });
  assert.equal(one("Revenue reached $31,140 million.").currency, "$");
  assert.deepEqual(one("Revenue was EUR 5,2 billion."), { metric: "Revenue", value: 5.2, unit: "billion", currency: "€", kind: "money", baseValue: 5200 });
  const margin = one("Operating margin reached -2.5% last year.");
  assert.deepEqual([margin.metric, margin.value, margin.kind], ["Operating margin", -2.5, "%"]);
  const both = extractNumericClaims("Revenue reached EUR 153.2 billion and adjusted margin was 12.6%.");
  assert.ok(both.some(c => c.value === 153.2 && c.unit === "billion" && c.baseValue === 153200 && c.currency === "€"));
  assert.ok(both.some(c => c.value === 12.6 && c.kind === "%" && c.currency === null));
  assert.equal(isTabular("Consolidated Revenue (€ million) 69,865 67,240 +3.9% Operating Profit 6,280 6,050"), true);
  assert.equal(isTabular("Fully electric deliveries grew by 24.3% to 375,780 units."), false);
});

test("compares related metric labels", () => {
  assert.ok(similarity("adjusted return on sales cars", "cars adjusted return on sales") > 0.8);
  assert.ok(similarity("revenue", "battery production capacity") < 0.2);
});
