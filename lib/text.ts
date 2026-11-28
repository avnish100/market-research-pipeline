import crypto from "node:crypto";

export function normalizeText(text: string): string {
  return text.replace(/\u0000/g, " ").replace(/\s+/g, " ").replace(/([a-z])-\s+([a-z])/gi, "$1$2").trim();
}

export function splitEvidence(text: string): string[] {
  const clean = normalizeText(text);
  const sentences = clean.split(/(?<=[.!?])\s+(?=[A-Z0-9])/);
  const chunks: string[] = [];
  let current = "";
  for (const sentence of sentences) {
    if (sentence.length < 25) continue;
    if ((current + " " + sentence).length > 850 && current) { chunks.push(current); current = sentence; }
    else current = current ? `${current} ${sentence}` : sentence;
  }
  if (current.length > 40) chunks.push(current);
  return chunks;
}

export function fingerprint(text: string): string {
  const canonical = text.toLowerCase().replace(/[^a-z0-9%€$£]/g, "").slice(0, 800);
  return crypto.createHash("sha1").update(canonical).digest("hex");
}

export function isNoise(text: string): boolean {
  const lower = text.toLowerCase();
  const boilerplate = ["forward-looking statements", "all rights reserved", "table of contents", "this document may contain", "registered office", "independent auditor's report"];
  const letterRatio = (text.match(/[a-z]/gi)?.length || 0) / Math.max(text.length, 1);
  return text.length < 45 || letterRatio < 0.45 || boilerplate.some(x => lower.includes(x));
}

export type DetectedYear = { year: number; source: "text" | "filename" };

/**
 * Reads the reporting year from a report's cover text ("FISCAL YEAR 2025", "FY 2024/25" → 2025), falling back
 * to a year in the filename. Only the opening of the text is searched so prior-year table columns are ignored.
 */
export function detectReportYear(text: string, filename = ""): DetectedYear | null {
  const head = normalizeText(text).slice(0, 600);
  const fromText = head.match(/\b(?:fiscal\s+year|FY)\s*((?:19|20)\d{2})(?:\s*[/–-]\s*(\d{2,4}))?\b/i);
  if (fromText) return { year: fiscalEndYear(fromText[1], fromText[2]), source: "text" };
  const fromName = filename.match(/(?:^|[^0-9])((?:19|20)\d{2})(?:[_-]((?:19|20)?\d{2}))?(?![0-9])/);
  return fromName ? { year: fiscalEndYear(fromName[1], fromName[2]), source: "filename" } : null;
}

function fiscalEndYear(start: string, end?: string): number {
  const first = Number(start);
  if (!end) return first;
  const second = end.length === 2 ? Number(start.slice(0, 2) + end) : Number(end);
  return second === first + 1 ? second : first;
}

export type NumericClaim = { metric: string; value: number; unit: string };

export function extractNumericClaims(text: string): NumericClaim[] {
  const results: NumericClaim[] = [];
  const patterns = [
    /([A-Za-z][A-Za-z\s-]{3,45}?)\s+(?:was|were|reached|rose to|fell to|of|at)\s+(?:€|EUR\s*)?([\d,.]+)\s*(%|billion|million|bn|mn|vehicles|units)/gi,
    /([A-Za-z][A-Za-z\s-]{3,45}?)\s*[:–-]\s*(?:€|EUR\s*)?([\d,.]+)\s*(%|billion|million|bn|mn|vehicles|units)/gi,
  ];
  for (const pattern of patterns) {
    for (const match of text.matchAll(pattern)) {
      const value = Number(match[2].replace(/,/g, ""));
      if (!Number.isFinite(value)) continue;
      results.push({ metric: match[1].trim().replace(/\s+/g, " ").slice(-50), value, unit: match[3].toLowerCase() });
    }
  }
  return results.slice(0, 8);
}

export function similarity(a: string, b: string): number {
  const tokens = (s: string) => new Set(s.toLowerCase().split(/\W+/).filter(x => x.length > 3));
  const aa = tokens(a), bb = tokens(b); const intersection = [...aa].filter(x => bb.has(x)).length;
  return intersection / Math.max(new Set([...aa, ...bb]).size, 1);
}
