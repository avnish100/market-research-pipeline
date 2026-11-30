import type { Metadata } from "next";
import "./globals.css";
import "./approve-all.css";
import "./pipeline-details.css";
import "./reference-theme.css";
import "./research-modules.css";
import "./research-extensions.css";
import "./root-nav.css";
import "./studio.css";
import "./workflow.css";
import "./design-system.css";

export const metadata: Metadata = { title: "Market Research Workspace", description: "Human-led automotive market intelligence" };

export default function RootLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  return <html lang="en"><body>{children}</body></html>;
}
