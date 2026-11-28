import type { Metadata } from "next";
import "./globals.css";

export const metadata: Metadata = { title: "Axon Research OS", description: "Human-led automotive market intelligence" };

export default function RootLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  return <html lang="en"><body>{children}</body></html>;
}
