"use client";

/** Opens the browser's print dialog; the report's print CSS lays it out as A4 pages, so "Save as PDF" gives the PDF. */
export default function PrintButton() {
  return <button className="button" onClick={() => window.print()}>Download PDF ↓</button>;
}
