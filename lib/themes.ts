/** The research themes. Keywords select evidence for each theme; `matches` maps free-form LLM labels onto a theme. */
export const THEMES: Array<{ name: string; keywords: string[]; matches: RegExp }> = [
  { name: "Financial performance", keywords: ["revenue", "margin", "profit", "ebit", "cash flow", "return on sales", "earnings"], matches: /financ|revenue|profit|margin|earning|cash/i },
  { name: "Electrification", keywords: ["electric", "bev", "battery", "charging", "electrification", "zero-emission"], matches: /electri|\bbev|battery|\bev\b|charging/i },
  { name: "Competitive position", keywords: ["market share", "deliveries", "sales volume", "competition", "position", "premium"], matches: /compet|position|market share|deliver|volume/i },
  { name: "Segments", keywords: ["segment", "passenger cars", "commercial vehicles", "mobility", "financial services"], matches: /segment|division|brand|portfolio|luxury|\bvans?\b/i },
  { name: "Consumer demand", keywords: ["demand", "customer", "orders", "consumer", "pricing", "affordability"], matches: /demand|consumer|customer|pricing|order|region/i },
  { name: "Risks", keywords: ["risk", "uncertainty", "shortage", "regulation", "tariff", "supply chain", "impairment"], matches: /risk|headwind|uncertain|pressure|threat|tariff|regulat/i },
  { name: "Opportunities", keywords: ["opportunity", "growth", "expansion", "launch", "investment", "software", "autonomous"], matches: /opportunit|growth|invest|strateg|roadmap|innovat|launch|software/i },
];

export const OTHER_THEME = "Other themes";

/** Maps a category label to a theme: exact name first, then keywords in the label, then in the insight title. */
export function themeFor(category: string, title = ""): string {
  const exact = THEMES.find(t => t.name.toLowerCase() === category.trim().toLowerCase());
  if (exact) return exact.name;
  return (THEMES.find(t => t.matches.test(category)) || THEMES.find(t => t.matches.test(title)))?.name || OTHER_THEME;
}

/** A research theme that some companies, or all of them, have no supporting passage for. */
export type ThemeGap = { theme: string; missing: string[]; empty: boolean };

const keywordScore = (content: string, keywords: string[]) => {
  const lower = content.toLowerCase();
  return keywords.reduce((n, key) => n + (lower.includes(key) ? 1 : 0), 0);
};

/**
 * Passages that mention a theme, per company, best first (by how many of the theme's keywords they contain). Companies
 * are ordered by their best passage, so the strongest evidence still comes first.
 */
export function rankByCompany<T extends { content: string; company: string }>(rows: readonly T[], keywords: readonly string[]): Map<string, T[]> {
  const scored = rows.map(row => ({ row, score: keywordScore(row.content, [...keywords]) })).filter(x => x.score > 0).sort((a, b) => b.score - a.score);
  const ranked = new Map<string, T[]>();
  for (const { row } of scored) ranked.set(row.company, [...(ranked.get(row.company) || []), row]);
  return ranked;
}

/** Takes one passage per company per round until `limit`, so one company with many passages cannot crowd out the others. */
export function roundRobin<T>(ranked: ReadonlyMap<string, readonly T[]>, limit = 6): T[] {
  const picked: T[] = [];
  const lists = [...ranked.values()];
  for (let round = 0; picked.length < limit && lists.some(list => round < list.length); round++)
    for (const list of lists) if (round < list.length && picked.length < limit) picked.push(list[round]!);
  return picked;
}

/** Themes with no passage for some companies (or none at all), in the order given. Fully covered themes are left out. */
export function themeGaps(rankedByTheme: Readonly<Record<string, ReadonlyMap<string, readonly unknown[]>>>, companies: readonly string[]): ThemeGap[] {
  return Object.entries(rankedByTheme).flatMap(([theme, ranked]) => {
    const missing = companies.filter(company => !ranked.has(company));
    return missing.length ? [{ theme, missing, empty: missing.length === companies.length }] : [];
  });
}

/** The gaps as sentences, shared by the report caveats, the Markdown methodology and the run metrics. */
export function gapLines(gaps: readonly ThemeGap[]): string[] {
  const empty = gaps.filter(g => g.empty).map(g => g.theme);
  return [
    ...(empty.length ? [`No evidence was found for ${empty.join(", ")}.`] : []),
    ...gaps.filter(g => !g.empty).map(g => `${g.theme} has no supporting passages for ${g.missing.join(", ")}.`),
  ];
}
