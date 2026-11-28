import test from "node:test";
import assert from "node:assert/strict";
import { extractNumericClaims, isNoise, normalizeText, similarity, splitEvidence } from "../lib/text";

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
