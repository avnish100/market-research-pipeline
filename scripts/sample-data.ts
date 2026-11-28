/**
 * Synthetic FY2024 annual reports (BMW, Audi, Mercedes-Benz, JLR) and the ground truth for all eight sample reports.
 * FY2024 values are the prior-year columns of the FY2025 originals in samples/reports; FY2023 comparatives are invented
 * but internally consistent. Every figure rendered into a FY2024 PDF is recorded as ground truth by the builder, so the
 * PDFs and samples/ground-truth.json cannot drift apart. Three conflicts are planted deliberately (see `plant`).
 */
import type { Block } from "./pdf-writer";

export type Unit = "million" | "%" | "units";
export type Currency = "EUR" | "GBP";
export type Figure = { company: string; year: number; metric: string; key?: string; value: number; unit: Unit; currency?: Currency; section: string };
export type Conflict = { company: string; year: number; metric: string; unit: Unit; correct: number; planted: number; sections: [string, string] };
export type SampleReport = { file: string; company: string; year: number; generated: boolean; blocks?: Block[]; footer?: string; figures: Figure[]; conflicts: Conflict[] };

const n = (v: number) => v.toLocaleString("en-US", { maximumFractionDigits: 2 });
const pct = (v: number) => `${v.toFixed(1)}%`;
const yoy = (v: number, prior: number) => { const c = (v / prior - 1) * 100; return `${c >= 0 ? "+" : ""}${c.toFixed(1)}%`; };
const bps = (v: number, prior: number) => { const d = Math.round((v - prior) * 100); return `${d > 0 ? "+" : ""}${d} bps`; };
const share = (part: number, whole: number) => pct((part / whole) * 100);

type Row = { label: string; metric: string; key?: string; unit: Unit; value: number; prior: number; extra?: string[] };

class ReportBuilder {
  blocks: Block[] = []; figures: Figure[] = []; conflicts: Conflict[] = []; private section = "Cover";
  constructor(readonly company: string, readonly year: number, readonly currency: Currency) {}
  private get sym() { return this.currency === "EUR" ? "€" : "£"; }

  record(metric: string, value: number, unit: Unit, key?: string) {
    if (this.figures.some(f => f.metric === metric)) return;
    this.figures.push({ company: this.company, year: this.year, metric, ...(key ? { key } : {}), value, unit, ...(unit === "million" ? { currency: this.currency } : {}), section: this.section });
  }
  /** Prose helpers: record the figure and return it formatted for the sentence. */
  money(metric: string, value: number, key?: string) { this.record(metric, value, "million", key); return `${this.sym}${n(value)} million`; }
  percent(metric: string, value: number, key?: string) { const rounded = Math.round(value * 10) / 10; this.record(metric, rounded, "%", key); return pct(rounded); }
  units(metric: string, value: number, key?: string) { this.record(metric, value, "units", key); return n(value); }
  /** States `metric` a second time with a wrong value, in prose that the claim extractor reads the same way as the first statement. */
  plant(metric: string, correct: number, planted: number, unit: Unit, firstSection: string) {
    this.conflicts.push({ company: this.company, year: this.year, metric, unit, correct, planted, sections: [firstSection, this.section] });
    return unit === "million" ? `${this.sym}${n(planted)} million` : unit === "%" ? pct(planted) : n(planted);
  }

  kicker(text: string) { this.blocks.push({ kind: "kicker", text }); }
  title(text: string, subtitle: string, notice: string) { this.blocks.push({ kind: "title", text }, { kind: "subtitle", text: subtitle }, { kind: "notice", text: notice }); }
  heading(text: string) { this.section = text; this.blocks.push({ kind: "heading", text }); }
  para(text: string) { this.blocks.push({ kind: "para", text }); }
  bullet(text: string) { this.blocks.push({ kind: "bullet", text }); }
  table(columns: number[], header: string[], rows: Row[], change: "yoy" | "none" = "yoy") {
    this.blocks.push({ kind: "table", columns, header, rows: rows.map(r => {
      this.record(r.metric, r.value, r.unit, r.key);
      const fmt = (v: number) => r.unit === "%" ? pct(v) : n(v);
      const delta = change === "none" ? [] : [r.unit === "%" ? bps(r.value, r.prior) : yoy(r.value, r.prior)];
      return [r.label, fmt(r.value), fmt(r.prior), ...delta, ...(r.extra || [])];
    }) });
  }
  done(file: string, footer: string): SampleReport {
    return { file, company: this.company, year: this.year, generated: true, blocks: this.blocks, footer, figures: this.figures, conflicts: this.conflicts };
  }
}

const notice = (what: string) => `Dataset Notice: All ${what} in this report are synthetic placeholder values created exclusively for hackathon prototyping and automated data analysis. They do not describe the real company.`;
const KPI = [0, 270, 340, 410];

function bmw2024(): SampleReport {
  const r = new ReportBuilder("BMW", 2024, "EUR");
  const del = { total: 2555230, bmw: 2253800, mini: 295400, rr: 6030, bev: 375780, phev: 190420, ice: 1989030 };
  const prev = { total: 2478600, bmw: 2190300, mini: 282400, rr: 5900, bev: 302400, phev: 176900, ice: 1999300 };
  r.kicker("SYNTHETIC HACKATHON DATASET • FISCAL YEAR 2024");
  r.title("BMW Group Annual Financial & Operational Report", "Bayerische Motoren Werke Aktiengesellschaft — Consolidated Performance Overview", notice("financial figures, unit volumes and corporate milestones"));
  r.heading("1. Executive Summary & Strategic Highlights");
  const highlights = "1. Executive Summary & Strategic Highlights";
  r.para(`In fiscal year 2024, BMW Group sustained premium pricing while preparing the launch of the Neue Klasse architecture. Group revenues reached ${r.money("Group revenues", 152180, "revenue")}, a 4.1% increase on the prior year, supported by upper-segment models and a growing battery-electric line-up.`);
  r.para(`Global customer deliveries totaled ${r.units("Total automotive deliveries", del.total, "total_deliveries")} vehicles across the BMW, MINI and Rolls-Royce marques. Fully electric vehicle deliveries grew by ${yoy(del.bev, prev.bev).slice(1)} to ${r.units("BEV deliveries", del.bev, "bev_deliveries")} units, accounting for ${r.percent("BEV share of deliveries", (del.bev / del.total) * 100, "bev_share")} of total group volume.`);
  r.heading("2. Consolidated Key Performance Indicators (FY 2023 – FY 2024)");
  r.table(KPI, ["Metric", "FY 2024", "FY 2023", "YoY Change"], [
    { label: "Group Revenues (€ million)", metric: "Group revenues", unit: "million", value: 152180, prior: 146250 },
    { label: "Automotive Segment Revenues (€ million)", metric: "Automotive segment revenues", unit: "million", value: 131450, prior: 127020 },
    { label: "Profit Before Financial Result / EBIT (€ million)", metric: "EBIT", key: "ebit", unit: "million", value: 18120, prior: 17560 },
    { label: "Automotive EBIT Margin (%)", metric: "Automotive EBIT margin", key: "operating_margin", unit: "%", value: 10.1, prior: 9.8 },
    { label: "Profit Before Tax / EBT (€ million)", metric: "Profit before tax", key: "profit_before_tax", unit: "million", value: 17390, prior: 16780 },
    { label: "Net Profit (€ million)", metric: "Net profit", key: "net_profit", unit: "million", value: 12110, prior: 11690 },
    { label: "Research & Development Expenditure (€ million)", metric: "Research and development expenditure", key: "rnd", unit: "million", value: 7650, prior: 7120 },
    { label: "Free Cash Flow — Automotive Segment (€ million)", metric: "Free cash flow automotive", key: "free_cash_flow", unit: "million", value: 6890, prior: 6410 },
  ]);
  r.heading("3. Brand & Powertrain Delivery Breakdown");
  r.para("The core BMW brand delivered more vehicles than in any previous year, led by the X-model Sports Activity Vehicles and the i4, i5 and iX electric series. MINI prepared the changeover to its new product family.");
  r.table([0, 250, 330, 410], ["Brand / Powertrain Category", "2024 Units", "2023 Units", "Share of Total"], [
    { label: "BMW Brand", metric: "BMW brand deliveries", unit: "units", value: del.bmw, prior: prev.bmw, extra: [share(del.bmw, del.total)] },
    { label: "MINI Brand", metric: "MINI brand deliveries", unit: "units", value: del.mini, prior: prev.mini, extra: [share(del.mini, del.total)] },
    { label: "Rolls-Royce Motor Cars", metric: "Rolls-Royce deliveries", unit: "units", value: del.rr, prior: prev.rr, extra: [share(del.rr, del.total)] },
    { label: "Total Automotive Deliveries", metric: "Total automotive deliveries", unit: "units", value: del.total, prior: prev.total, extra: ["100.0%"] },
    { label: "Battery Electric Vehicles (BEV)", metric: "BEV deliveries", unit: "units", value: del.bev, prior: prev.bev, extra: [share(del.bev, del.total)] },
    { label: "Plug-in Hybrid Electric Vehicles (PHEV)", metric: "PHEV deliveries", unit: "units", value: del.phev, prior: prev.phev, extra: [share(del.phev, del.total)] },
    { label: "Internal Combustion & Mild Hybrid (ICE/MHEV)", metric: "ICE and mild hybrid deliveries", unit: "units", value: del.ice, prior: prev.ice, extra: [share(del.ice, del.total)] },
  ], "none");
  r.heading("4. Regional Sales Distribution");
  r.para("Asia remained the largest sales region for BMW Group in 2024, narrowly ahead of Europe. In the Americas, deliveries rose on the back of locally produced SAV models from Plant Spartanburg.");
  r.table([0, 250, 330, 410], ["Geographic Market", "2024 Deliveries", "2023 Deliveries", "Regional Revenue (€M)"], [
    { label: "Europe (incl. Germany & UK)", metric: "Europe deliveries", unit: "units", value: 965100, prior: 941300, extra: ["59,040"] },
    { label: "Asia (incl. China)", metric: "Asia deliveries", unit: "units", value: 1004200, prior: 1012600, extra: ["55,310"] },
    { label: "Americas (incl. USA)", metric: "Americas deliveries", unit: "units", value: 481930, prior: 432100, extra: ["31,250"] },
    { label: "Other Markets", metric: "Other markets deliveries", unit: "units", value: 104000, prior: 92600, extra: ["6,580"] },
    { label: "Consolidated Global Total", metric: "Total automotive deliveries", unit: "units", value: del.total, prior: prev.total, extra: ["152,180"] },
  ], "none");
  r.heading("5. Consolidated Income Statement & Balance Sheet Extract");
  r.para(`In the consolidated income statement, group revenues were ${r.plant("Group revenues", 152180, 134600, "million", highlights)} after intra-group eliminations, with cost of sales rising in line with volume.`);
  r.bullet(`Total Assets: ${r.money("Total assets", 250890)} (2023: €244,700 million), reflecting higher leased products and capital investment.`);
  r.bullet(`Total Equity: ${r.money("Total equity", 92920)} (2023: €89,450 million), an equity ratio of ${r.percent("Equity ratio", (92920 / 250890) * 100)}.`);
  return r.done("BMW_FY2024.pdf", "BMW Group — Synthetic Annual Report FY 2024");
}

function audi2024(): SampleReport {
  const r = new ReportBuilder("Audi", 2024, "EUR");
  r.kicker("SYNTHETIC HACKATHON DATASET • FISCAL YEAR 2024");
  r.title("Audi Group Annual Report & Financial Review", "Brand Group Progressive — Audi, Bentley, Lamborghini & Ducati Consolidated Performance", notice("financial results, brand delivery figures and regional tables"));
  r.heading("01 Executive Management Summary");
  const highlights = "01 Executive Management Summary";
  r.para(`Audi Group (Brand Group Progressive) closed fiscal year 2024 with consolidated revenues of ${r.money("Consolidated revenue", 69865, "revenue")} as the first models on the Premium Platform Electric (PPE) reached customers.`);
  r.para(`Operating profit reached ${r.money("Operating profit", 6280, "ebit")}, corresponding to an operating return on sales of ${r.percent("Operating return on sales", (6280 / 69865) * 100, "operating_margin")}.`);
  r.para(`Total customer deliveries across the Audi, Bentley and Lamborghini automotive brands stood at ${r.units("Automotive deliveries", 1868872, "total_deliveries")} vehicles, alongside ${r.units("Ducati motorcycle deliveries", 58224)} motorcycles delivered by Ducati. Fully electric deliveries of the core Audi brand rose by ${yoy(178000, 151200).slice(1)} to ${r.units("Audi brand BEV deliveries", 178000, "bev_deliveries")} units, led by the Q8 e-tron and the new Q6 e-tron.`);
  r.heading("02 Consolidated Key Figures (FY 2023 – FY 2024)");
  r.table(KPI, ["Key Indicator", "FY 2024", "FY 2023", "YoY Variance"], [
    { label: "Consolidated Revenue (€ million)", metric: "Consolidated revenue", unit: "million", value: 69865, prior: 67240 },
    { label: "Operating Profit (€ million)", metric: "Operating profit", unit: "million", value: 6280, prior: 6050 },
    { label: "Operating Return on Sales (%)", metric: "Operating return on sales", unit: "%", value: 9.0, prior: 9.0 },
    { label: "Financial Result (€ million)", metric: "Financial result", unit: "million", value: 1420, prior: 1280 },
    { label: "Profit Before Tax (€ million)", metric: "Profit before tax", key: "profit_before_tax", unit: "million", value: 7700, prior: 7330 },
    { label: "Profit After Tax (€ million)", metric: "Profit after tax", key: "net_profit", unit: "million", value: 6110, prior: 5840 },
    { label: "Net Cash Flow (€ million)", metric: "Net cash flow", key: "free_cash_flow", unit: "million", value: 4740, prior: 4520 },
    { label: "Capital Expenditure Ratio (%)", metric: "Capital expenditure ratio", unit: "%", value: 4.4, prior: 4.2 },
  ]);
  r.heading("03 Brand Group Progressive Portfolio Performance");
  r.para("Lamborghini and Bentley again contributed well above their volume share to group operating profit, with Lamborghini reporting an operating margin above 36%.");
  r.table([0, 180, 260, 340, 420], ["Brand", "2024 Deliveries", "2023 Deliveries", "Revenue (€M)", "Operating Profit (€M)"], [
    { label: "Audi Brand", metric: "Audi brand deliveries", unit: "units", value: 1845200, prior: 1812900, extra: ["63,190", "4,590"] },
    { label: "Bentley Motors", metric: "Bentley deliveries", unit: "units", value: 13560, prior: 13120, extra: ["2,960", "600"] },
    { label: "Automobili Lamborghini", metric: "Lamborghini deliveries", unit: "units", value: 10112, prior: 9530, extra: ["2,690", "975"] },
    { label: "Ducati (Motorcycles)", metric: "Ducati motorcycle deliveries", unit: "units", value: 58224, prior: 56800, extra: ["1,025", "115"] },
    { label: "Group Total (deliveries excl. Ducati)", metric: "Automotive deliveries", unit: "units", value: 1868872, prior: 1835550, extra: ["69,865", "6,280"] },
  ], "none");
  r.heading("04 Audi Core Brand Regional Deliveries");
  r.table([0, 250, 330, 410], ["Region", "2024 Units", "2023 Units", "YoY Change"], [
    { label: "Europe (incl. Germany)", metric: "Europe deliveries", unit: "units", value: 747600, prior: 731500 },
    { label: "China (incl. Hong Kong)", metric: "China deliveries", unit: "units", value: 729040, prior: 741200 },
    { label: "North America (incl. USA)", metric: "North America deliveries", unit: "units", value: 268400, prior: 247300 },
    { label: "Overseas Markets", metric: "Overseas deliveries", unit: "units", value: 100160, prior: 92900 },
    { label: "Audi Brand Total", metric: "Audi brand deliveries", unit: "units", value: 1845200, prior: 1812900 },
  ]);
  r.heading("05 Group Income Statement Extract");
  r.para(`In the group income statement, operating profit was ${r.plant("Operating profit", 6280, 6010, "million", highlights)} after reclassification of brand-related restructuring expenses.`);
  r.bullet("PPE rollout: series production of the Q6 e-tron started in Ingolstadt, with the A6 e-tron prepared for launch.");
  r.bullet(`Circular economy: secondary aluminium and recycled polymer content in new platforms rose to ${r.percent("Recycled material content", 22.8)} by weight.`);
  return r.done("Audi_FY2024.pdf", "AUDI AG — Synthetic Annual Report FY 2024");
}

function mercedes2024(): SampleReport {
  const r = new ReportBuilder("Mercedes-Benz", 2024, "EUR");
  const cars = 2043100, vans = 438600, bev = 222100, phev = 168300;
  r.kicker("SYNTHETIC HACKATHON DATASET • FISCAL YEAR 2024");
  r.title("Mercedes-Benz Group AG Annual Report", "Luxury Mobility, Commercial Vans & Digital Ecosystems — Consolidated Results", notice("financial statements, unit sales and segment metrics"));
  r.heading("1. Chairman’s Overview & Financial Highlights");
  r.para(`Mercedes-Benz Group protected profitability in fiscal year 2024 despite softer demand in China and intense electric vehicle competition. Consolidated revenue totaled ${r.money("Group revenue", 145590, "revenue")}, supported by pricing discipline in Top-End Luxury vehicles and record results at Mercedes-Benz Vans.`);
  r.para(`Adjusted Group EBIT reached ${r.money("Adjusted EBIT", 16780, "ebit")}, with an adjusted return on sales of ${r.percent("Mercedes-Benz Cars adjusted return on sales", (12500 / 109650) * 100, "operating_margin")} in Mercedes-Benz Cars and ${r.percent("Mercedes-Benz Vans adjusted return on sales", (2890 / 19870) * 100)} in Mercedes-Benz Vans.`);
  r.heading("2. Consolidated Financial Summary (FY 2023 – FY 2024)");
  r.table(KPI, ["Financial Metric", "FY 2024", "FY 2023", "Change (%)"], [
    { label: "Group Revenue (€ million)", metric: "Group revenue", unit: "million", value: 145590, prior: 141300 },
    { label: "EBIT — Reported (€ million)", metric: "EBIT reported", unit: "million", value: 16210, prior: 15640 },
    { label: "EBIT — Adjusted (€ million)", metric: "Adjusted EBIT", unit: "million", value: 16780, prior: 16220 },
    { label: "Net Profit (€ million)", metric: "Net profit", key: "net_profit", unit: "million", value: 11640, prior: 11020 },
    { label: "Free Cash Flow — Industrial Business (€ million)", metric: "Free cash flow industrial business", key: "free_cash_flow", unit: "million", value: 9120, prior: 8870 },
    { label: "Net Liquidity — Industrial Business (€ million)", metric: "Net liquidity industrial business", unit: "million", value: 29400, prior: 27850 },
    { label: "Research & Development Costs (€ million)", metric: "Research and development costs", key: "rnd", unit: "million", value: 8740, prior: 8310 },
  ]);
  r.heading("3. Division Performance & Unit Sales");
  r.para(`Mercedes-Benz Cars sold ${r.units("Mercedes-Benz Cars unit sales", cars, "total_deliveries")} passenger vehicles in 2024, and Mercedes-Benz Vans delivered ${r.units("Mercedes-Benz Vans unit sales", vans)} vans as eSprinter demand grew.`);
  r.blocks.push({ kind: "table", columns: [0, 170, 260, 350, 430], header: ["Division / Segment", "Revenue (€M)", "Adjusted EBIT (€M)", "Adjusted RoS / RoE", "Unit Sales"], rows: [
    ["Mercedes-Benz Cars", "109,650", "12,500", "11.4% (RoS)", n(cars)],
    ["Mercedes-Benz Vans", "19,870", "2,890", "14.5% (RoS)", n(vans)],
    ["Mercedes-Benz Mobility", "26,070", "1,640", "12.1% (RoE)", "—"],
    ["Reconciliation", "-10,000", "-250", "—", "—"],
    ["Group Total", "145,590", "16,780", "11.5% (Group)", n(cars + vans)],
  ] });
  r.heading("4. Electrification Mix & Regional Footprint");
  const electrification = "4. Electrification Mix & Regional Footprint";
  r.para("Electrified models gained share in every sales region.");
  r.para(`Battery-electric passenger car deliveries reached ${r.units("Battery-electric passenger car deliveries", bev, "bev_deliveries")} units (${yoy(bev, 194500)} YoY), while plug-in hybrids added ${r.units("Plug-in hybrid passenger car deliveries", phev)} units, bringing xEV penetration to ${r.percent("xEV share of Mercedes-Benz Cars volume", ((bev + phev) / cars) * 100)} of Mercedes-Benz Cars volume.`);
  r.table([0, 250, 330, 410], ["Sales Region (Passenger Cars)", "2024 Units", "2023 Units", "BEV Share (%)"], [
    { label: "Asia (incl. China)", metric: "Asia passenger car sales", unit: "units", value: 981400, prior: 995600, extra: ["9.8%"] },
    { label: "Europe (incl. Germany)", metric: "Europe passenger car sales", unit: "units", value: 659800, prior: 641200, extra: ["15.6%"] },
    { label: "North America (incl. USA)", metric: "North America passenger car sales", unit: "units", value: 341200, prior: 322900, extra: ["8.1%"] },
    { label: "Rest of World", metric: "Rest of world passenger car sales", unit: "units", value: 60700, prior: 58000, extra: ["6.4%"] },
    { label: "Total Cars", metric: "Mercedes-Benz Cars unit sales", unit: "units", value: cars, prior: 2017700, extra: [share(bev, cars)] },
  ], "none");
  r.heading("5. Unit Sales Statistics");
  r.para(`According to the unit sales statistics, battery-electric passenger car deliveries were ${r.plant("Battery-electric passenger car deliveries", bev, 236400, "units", electrification)} units in 2024, including vehicles delivered to rental fleets.`);
  r.bullet("Carbon neutral production: all company-owned passenger car and van assembly plants operated with net carbon-neutral energy balances.");
  r.bullet(`Charging infrastructure: the Mercedes-Benz High-Power Charging Network grew to ${r.units("High-power charging points", 2120)} charging points.`);
  return r.done("Mercedes-Benz_FY2024.pdf", "Mercedes-Benz Group AG — Synthetic Annual Report FY 2024");
}

function jlr2024(): SampleReport {
  const r = new ReportBuilder("JLR", 2024, "GBP");
  const whole = { rr: 198500, def: 112300, disc: 44900, jag: 45600 }, wholeTotal = 401300;
  r.kicker("SYNTHETIC HACKATHON DATASET • FISCAL YEAR 2023/24");
  r.title("JLR (Jaguar Land Rover) Annual Report", "House of Brands: Range Rover, Defender, Discovery & Jaguar — Consolidated Financial Review", notice("GBP financial figures, wholesale volumes and debt metrics"));
  r.heading("1. Reimagine Strategy & Financial Performance");
  r.para(`JLR improved profitability in fiscal year 2023/24 (ended March 31, 2024), driven by demand for high-margin Range Rover and Defender models. Full-year revenue climbed ${yoy(28995, 26120).slice(1)} to ${r.money("Revenue", 28995, "revenue")}, while profit before tax and exceptional items rose to ${r.money("Profit before tax and exceptional items", 2210, "profit_before_tax")}.`);
  r.para(`Operating cash generation reduced net debt to ${r.money("Net debt", 1590)} at fiscal year-end, while Jaguar prepared its transformation into an all-electric modern luxury brand.`);
  r.heading("2. Consolidated Financial Summary (FY23 – FY24)");
  r.table(KPI, ["Financial Metric (£ million)", "FY 2023/24", "FY 2022/23", "YoY Change"], [
    { label: "Revenue (£ million)", metric: "Revenue", unit: "million", value: 28995, prior: 26120 },
    { label: "EBITDA (£ million)", metric: "EBITDA", unit: "million", value: 4610, prior: 3980 },
    { label: "EBITDA Margin (%)", metric: "EBITDA margin", unit: "%", value: 15.9, prior: 15.2 },
    { label: "EBIT Margin (%)", metric: "EBIT margin", key: "operating_margin", unit: "%", value: 8.5, prior: 7.6 },
    { label: "Profit Before Tax & Exceptional Items (£ million)", metric: "Profit before tax and exceptional items", unit: "million", value: 2210, prior: 1870 },
    { label: "Profit After Tax (£ million)", metric: "Profit after tax", key: "net_profit", unit: "million", value: 1790, prior: 1520 },
    { label: "Free Cash Flow (£ million)", metric: "Free cash flow", key: "free_cash_flow", unit: "million", value: 2260, prior: 1960 },
    { label: "Net Debt as of March 31 (£ million)", metric: "Net debt", unit: "million", value: 1590, prior: 2840 },
  ]);
  r.heading("3. House of Brands Wholesale Volume Breakdown");
  r.para(`Total wholesale volumes (excluding the China Joint Venture) reached ${r.units("Total wholesales excluding CJLR", wholeTotal, "total_deliveries")} units. Range Rover, Range Rover Sport and Defender together accounted for ${share(whole.rr + whole.def, wholeTotal)} of wholesale volume, supporting average revenue per unit of about £${n(Math.round((28995e6 / wholeTotal) / 100) * 100)}.`);
  r.table([0, 250, 330, 410], ["Brand Pillar", "FY 2023/24 Units", "FY 2022/23 Units", "Share of Mix"], [
    { label: "Range Rover (incl. Sport, Velar, Evoque)", metric: "Range Rover wholesales", unit: "units", value: whole.rr, prior: 182300, extra: [share(whole.rr, wholeTotal)] },
    { label: "Defender (90, 110, 130)", metric: "Defender wholesales", unit: "units", value: whole.def, prior: 104700, extra: [share(whole.def, wholeTotal)] },
    { label: "Discovery (incl. Discovery Sport)", metric: "Discovery wholesales", unit: "units", value: whole.disc, prior: 41800, extra: [share(whole.disc, wholeTotal)] },
    { label: "Jaguar", metric: "Jaguar wholesales", unit: "units", value: whole.jag, prior: 47900, extra: [share(whole.jag, wholeTotal)] },
    { label: "Total Wholesales (excl. CJLR)", metric: "Total wholesales excluding CJLR", unit: "units", value: wholeTotal, prior: 376700, extra: ["100.0%"] },
  ], "none");
  r.heading("4. Regional Retail Sales Distribution");
  r.table([0, 250, 330, 410], ["Geographic Region", "FY 2023/24 Retail", "FY 2022/23 Retail", "YoY Change"], [
    { label: "North America", metric: "North America retail sales", unit: "units", value: 108400, prior: 96800 },
    { label: "China (incl. CJLR Joint Venture)", metric: "China retail sales", unit: "units", value: 106800, prior: 108900 },
    { label: "United Kingdom", metric: "United Kingdom retail sales", unit: "units", value: 81200, prior: 76300 },
    { label: "Europe (excl. UK)", metric: "Europe retail sales", unit: "units", value: 76900, prior: 73100 },
    { label: "Overseas Markets", metric: "Overseas retail sales", unit: "units", value: 58400, prior: 54700 },
    { label: "Global Retail Total", metric: "Global retail sales", unit: "units", value: 431700, prior: 409800 },
  ]);
  r.heading("Electrification & Capital Investment");
  r.bullet(`Investment programme: ${r.money("Engineering and capital investment", 3310)} deployed toward the Modular Longitudinal Architecture (MLA) and Electric Modular Architecture (EMA).`);
  r.bullet("Plug-in hybrid demand: Range Rover and Range Rover Sport PHEV deliveries grew 27% year-over-year, bridging to battery-electric variants.");
  return r.done("JLR_FY2024.pdf", "Jaguar Land Rover Automotive plc — Synthetic Annual Report FY24");
}

/** FY2025 originals (supplied PDFs, not generated): key figures transcribed from their text. */
type Transcribed = [metric: string, value: number, unit: Unit, key?: string];
function original(file: string, company: string, currency: Currency, figures: Transcribed[]): SampleReport {
  return { file, company, year: 2025, generated: false, conflicts: [],
    figures: figures.map(([metric, value, unit, key]) => ({ company, year: 2025, metric, ...(key ? { key } : {}), value, unit, ...(unit === "million" ? { currency } : {}), section: "Transcribed from the supplied FY2025 PDF" })) };
}

const fy2025: SampleReport[] = [
  original("BMW_FY2025.pdf", "BMW", "EUR", [
    ["Group revenues", 158420, "million", "revenue"], ["Automotive segment revenues", 136890, "million"], ["EBIT", 18640, "million", "ebit"],
    ["Automotive EBIT margin", 9.8, "%", "operating_margin"], ["Profit before tax", 17910, "million", "profit_before_tax"], ["EBT margin", 11.3, "%"],
    ["Net profit", 12540, "million", "net_profit"], ["Research and development expenditure", 8420, "million", "rnd"], ["Free cash flow automotive", 7180, "million", "free_cash_flow"],
    ["Total automotive deliveries", 2614800, "units", "total_deliveries"], ["BMW brand deliveries", 2312400, "units"], ["MINI brand deliveries", 296150, "units"],
    ["Rolls-Royce deliveries", 6250, "units"], ["BEV deliveries", 482500, "units", "bev_deliveries"], ["BEV share of deliveries", 18.5, "%", "bev_share"],
    ["PHEV deliveries", 215300, "units"], ["Europe deliveries", 998850, "units"], ["Asia deliveries", 991010, "units"], ["Americas deliveries", 512400, "units"],
    ["Total assets", 258940, "million"], ["Total equity", 96410, "million"], ["Equity ratio", 37.2, "%"],
  ]),
  original("Audi_FY2025.pdf", "Audi", "EUR", [
    ["Consolidated revenue", 71640, "million", "revenue"], ["Operating profit", 6480, "million", "ebit"], ["Operating return on sales", 9.0, "%", "operating_margin"],
    ["Financial result", 1310, "million"], ["Profit before tax", 7790, "million", "profit_before_tax"], ["Profit after tax", 6190, "million", "net_profit"],
    ["Net cash flow", 4850, "million", "free_cash_flow"], ["Capital expenditure ratio", 4.6, "%"], ["Automotive deliveries", 1894200, "units", "total_deliveries"],
    ["Ducati motorcycle deliveries", 60450, "units"], ["Audi brand BEV deliveries", 221800, "units", "bev_deliveries"], ["Audi brand deliveries", 1869450, "units"],
    ["Europe deliveries", 762400, "units"], ["China deliveries", 714900, "units"], ["North America deliveries", 284500, "units"],
  ]),
  original("Mercedes-Benz_FY2025.pdf", "Mercedes-Benz", "EUR", [
    ["Group revenue", 149850, "million", "revenue"], ["EBIT reported", 16890, "million"], ["Adjusted EBIT", 17420, "million", "ebit"], ["Net profit", 12180, "million", "net_profit"],
    ["Free cash flow industrial business", 9640, "million", "free_cash_flow"], ["Net liquidity industrial business", 31850, "million"], ["Research and development costs", 9150, "million", "rnd"],
    ["Mercedes-Benz Cars adjusted return on sales", 11.4, "%", "operating_margin"], ["Mercedes-Benz Vans adjusted return on sales", 15.1, "%"],
    ["Mercedes-Benz Cars unit sales", 2068400, "units", "total_deliveries"], ["Mercedes-Benz Vans unit sales", 452100, "units"],
    ["Battery-electric passenger car deliveries", 264750, "units", "bev_deliveries"], ["Plug-in hybrid passenger car deliveries", 181900, "units"], ["xEV share of Mercedes-Benz Cars volume", 21.6, "%"],
    ["Asia passenger car sales", 968200, "units"], ["Europe passenger car sales", 684900, "units"], ["North America passenger car sales", 356400, "units"],
  ]),
  original("JLR_FY2025.pdf", "JLR", "GBP", [
    ["Revenue", 31140, "million", "revenue"], ["EBITDA", 5120, "million"], ["EBITDA margin", 16.4, "%"], ["EBIT margin", 9.2, "%", "operating_margin"],
    ["Profit before tax and exceptional items", 2680, "million", "profit_before_tax"], ["Profit after tax", 2140, "million", "net_profit"], ["Free cash flow", 2410, "million", "free_cash_flow"],
    ["Net debt", 420, "million"], ["Total wholesales excluding CJLR", 428600, "units", "total_deliveries"], ["Range Rover wholesales", 216400, "units"],
    ["Defender wholesales", 119800, "units"], ["Discovery wholesales", 48200, "units"], ["Jaguar wholesales", 44200, "units"],
    ["North America retail sales", 124900, "units"], ["China retail sales", 104200, "units"], ["United Kingdom retail sales", 86500, "units"],
    ["Europe retail sales", 79400, "units"], ["Global retail sales", 458700, "units"], ["Engineering and capital investment", 3650, "million"],
  ]),
];

export function sampleReports(): SampleReport[] {
  return [bmw2024(), audi2024(), mercedes2024(), jlr2024(), ...fy2025];
}

/** Formats a figure the way it is printed in the reports, e.g. 152180 → "152,180", 10.1 → "10.1%". */
export function printed(figure: Pick<Figure, "value" | "unit">): string {
  return figure.unit === "%" ? pct(figure.value) : n(figure.value);
}
