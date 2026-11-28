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
