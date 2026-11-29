/**
 * KPI dictionary: reads a fixed set of headline KPIs from an annual report's own text, so companies can be compared
 * side by side. Each KPI lists the phrasings companies use (table rows and sentences) in priority order, and each
 * phrasing carries a definition label; differing definitions become comparability caveats in the report.
 * Rule-based and tuned to the sample reports; real filings need more phrasings (roadmap). Pure: no database access.
 */
import type { ClaimKind } from "./text";

export type KpiKey ="revenue" | "ebit" | "operating_margin" | "net_profit" | "deliveries" | "bev_deliveries" | "bev_share";
export type KpiUnit = "money" | "%" | "units";
export type KpiDef = { key: KpiKey; label: string; unit: KpiUnit; derived?: boolean };
export type ExtractedKpi = { key: KpiKey; value: number; currency?: "€" | "£"; definition: string; quote: string; page: number };

export const KPIS: KpiDef[] = [
  { key: "revenue", label: "Revenue", unit: "money" },
  { key: "ebit", label: "Operating profit (EBIT)", unit: "money" },
  { key: "operating_margin", label: "Operating margin", unit: "%" },
  { key: "net_profit", label: "Net profit", unit: "money" },
  { key: "deliveries", label: "Deliveries", unit: "units" },
  { key: "bev_deliveries", label: "BEV deliveries", unit: "units" },
  { key: "bev_share", label: "BEV share of deliveries", unit: "%", derived: true },
];

const S = String.raw`\s+`;
const MONEY = String.raw`\(([€£])\s*million\)\s+([\d,.]+)`;
type Phrasing = { pattern: RegExp; definition: string | ((m: RegExpMatchArray) => string) };
// Case-sensitive on purpose: phrasings follow the reports' capitalisation, and the division-name capture relies on it.
const P = (source: string, definition: Phrasing["definition"]): Phrasing => ({ pattern: new RegExp(source), definition });

const PHRASINGS: Record<Exclude<KpiKey, "bev_share">, Phrasing[]> = {
  revenue: [P(String.raw`(?<!(?:Segment|Regional|Division)\s+)\b(?:Group\s+|Consolidated\s+)?Revenues?${S}${MONEY}`, "Group revenue")],
  ebit: [
    P(String.raw`EBIT\s+[—–-]\s+Adjusted${S}${MONEY}`, "Adjusted group EBIT"),
    P(String.raw`Profit\s+Before\s+Financial\s+Result\s*\/\s*EBIT${S}${MONEY}`, "EBIT (profit before financial result)"),
    P(String.raw`Operating\s+Profit${S}${MONEY}`, "Operating profit"),
  ],
  operating_margin: [
    P(String.raw`Automotive\s+EBIT\s+Margin\s+\(%\)\s+([\d.]+)%`, "Automotive segment EBIT margin"),
    P(String.raw`Operating\s+Return\s+on\s+Sales\s+\(%\)\s+([\d.]+)%`, "Group operating return on sales"),
    P(String.raw`adjusted\s+return\s+on\s+sales(?:\s+\(RoS\))?\s+of\s+([\d.]+)%\s+in\s+([A-Z][\w-]*(?:\s+[A-Z][\w-]*)*)`, m => `Adjusted return on sales, ${m[2]} division`),
    P(String.raw`\bEBIT\s+Margin\s+\(%\)\s+([\d.]+)%`, "Group EBIT margin"),
  ],
  net_profit: [
    P(String.raw`Net\s+Profit${S}${MONEY}`, "Net profit"),
    P(String.raw`Profit\s+After\s+Tax${S}${MONEY}`, "Net profit"),
  ],
  deliveries: [
    P(String.raw`Total\s+Automotive\s+Deliveries\s+([\d,]+)`, "Automotive deliveries, all brands"),
    P(String.raw`customer\s+deliveries\s+across\s+the\s+[^.]*?automotive\s+brands\s+stood\s+at\s+([\d,]+)\s+vehicles`, "Automotive deliveries, excluding motorcycles"),
    P(String.raw`\bCars\s+sold\s+([\d,]+)\s+passenger\s+vehicles`, "Passenger car unit sales, excluding vans"),
    P(String.raw`Total\s+Wholesales\s+\(excl\.\s*CJLR\)\s+([\d,]+)`, "Wholesales, excluding the China joint venture"),
  ],
  bev_deliveries: [
    P(String.raw`Battery\s+Electric\s+Vehicles\s+\(BEV\)\s+([\d,]+)`, "BEV deliveries, all brands"),
    P(String.raw`Fully\s+electric\s+(?:vehicle\s+)?deliveries\s+(?:from|of)\s+the\s+core\s+([\w-]+)\s+brand\s+rose\s+by\s+[\d.]+%\s+(?:year-over-year\s+)?to\s+([\d,]+)\s+units`, m => `BEV deliveries, core ${m[1]} brand only`),
    P(String.raw`Battery-electric\s+passenger\s+cars?\s+(?:\(BEVs?\)\s+|deliveries\s+)?reached\s+([\d,]+)\s+units`, "BEV passenger car deliveries, excluding vans"),
  ],
};

const PAGE_MARKER = /--\s*(\d+)\s+of\s+\d+\s*--/g;

/** Page of a character offset, from the "-- n of m --" markers pdf-parse writes at the end of each page. */
export function pageAt(text: string, index: number): number {
  let page = 1;
  for (const marker of text.matchAll(PAGE_MARKER)) { if (marker.index! >= index) break; page = Number(marker[1]) + 1; }
  return page;
}

const number = (raw: string) => Number(raw.replace(/,/g, ""));
const lastNumber = (m: RegExpMatchArray) => [...m].slice(1).reverse().find(g => g && /^[\d,.]+$/.test(g))!;

export function extractKpis(text: string): ExtractedKpi[] {
  const found: ExtractedKpi[] = [];
  for (const [key, phrasings] of Object.entries(PHRASINGS) as Array<[KpiKey, Phrasing[]]>) {
    for (const { pattern, definition } of phrasings) {
      const m = text.match(pattern);
      if (!m) continue;
      const currency = m.find(g => g === "€" || g === "£") as "€" | "£" | undefined;
      found.push({ key, value: number(lastNumber(m)), ...(currency ? { currency } : {}), definition: typeof definition === "string" ? definition : definition(m),
        quote: m[0].replace(/\s+/g, " ").trim(), page: pageAt(text, m.index!) });
      break;
    }
  }
  const bev = found.find(k => k.key === "bev_deliveries"), all = found.find(k => k.key === "deliveries");
  if (bev && all) found.push({ key: "bev_share", value: Math.round((bev.value / all.value) * 1000) / 10, definition: `${bev.definition} ÷ ${all.definition.toLowerCase()}`, quote: "Derived: BEV deliveries ÷ deliveries", page: bev.page });
  return found;
}

/** Words that qualify a headline figure without changing what it measures ("Adjusted Group EBIT" is still EBIT). */
const NEUTRAL_WORDS = new Set(["a", "an", "the", "to", "in", "with", "and", "while", "corresponding", "group", "consolidated", "total", "adjusted", "reported", "overall", "full-year", "annual"]);

/**
 * What remains of a label after the neutral words must be exactly one of these terms. Anything else, such as
 * "automotive revenues", "revenue growth" or "ebitda margin", is a different measure. "automotive" is allowed only
 * where the dictionary itself reports an automotive figure: the margin and the deliveries.
 */
const KPI_TERMS: Array<{ key: Exclude<KpiKey, "bev_share">; kind: ClaimKind; term: RegExp }> = [
  { key: "revenue", kind: "money", term: /^(sales )?revenues?$/ },
  { key: "ebit", kind: "money", term: /^(ebit|operating profit|operating result)$/ },
  { key: "net_profit", kind: "money", term: /^(net profit|net income|profit after tax)$/ },
  { key: "operating_margin", kind: "%", term: /^(automotive )?(ebit margin|operating margin|(operating )?return on sales)$/ },
  { key: "deliveries", kind: "units", term: /^(automotive |customer |vehicle )?deliveries$|^unit sales$|^wholesales$/ },
  { key: "bev_deliveries", kind: "units", term: /^(battery-electric|fully electric|bev)( passenger)?( cars?| vehicles?)? deliveries$/ },
];

/** True when a label or KPI definition names the adjusted variant of a measure ("Adjusted group EBIT"). */
export const isAdjusted = (label: string): boolean => /\badjusted\b/i.test(label);

/**
 * The headline KPI a claim reports, or null. Strict on purpose: a claim mapped here is compared with, and can override,
 * the figure in the report, so a sub-metric must never land on a headline KPI. The claim's kind must match the KPI's.
 *
 * An adjusted figure and the plain (reported) one are different measures. `adjustedHeadline` says which of the two the
 * report's own headline figure is, and only statements of that same variant map to the KPI.
 */
export function kpiForMetric(label: string, kind: ClaimKind, adjustedHeadline = false): Exclude<KpiKey, "bev_share"> | null {
  if (isAdjusted(label) !== adjustedHeadline) return null;
  const core = label.toLowerCase().split(/\s+/).filter(word => word && !NEUTRAL_WORDS.has(word)).join(" ");
  return KPI_TERMS.find(entry => entry.kind === kind && entry.term.test(core))?.key ?? null;
}

/** The claim unit used for a KPI's dictionary value: money is in millions. */
export const claimUnitFor = (unit: KpiUnit) => unit === "money" ? "million" : unit;

export function formatKpi(value: number | null, unit: KpiUnit, currency?: string): string {
  if (value === null) return "—";
  if (unit === "%") return `${value.toFixed(1)}%`;
  if (unit === "units") return value.toLocaleString("en-US");
  return `${currency || ""}${value.toLocaleString("en-US")}m`;
}

/** Change between two years: relative % for amounts and volumes, percentage points for ratios. */
export function formatChange(from: number | null, to: number | null, unit: KpiUnit): string | null {
  if (from === null || to === null || from === 0) return null;
  if (unit === "%") { const d = to - from; return `${d >= 0 ? "+" : "−"}${Math.abs(d).toFixed(1)} pp`; }
  const c = (to / from - 1) * 100;
  return `${c >= 0 ? "+" : "−"}${Math.abs(c).toFixed(1)}%`;
}
