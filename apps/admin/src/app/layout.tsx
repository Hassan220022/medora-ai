import type { Metadata } from "next";
import "./globals.css";
export const metadata: Metadata = {
  title: { default: "Medora Admin", template: "%s · Medora Admin" },
  description: "Medora AI administration: professional verification, model releases, audit. Minimal metadata only — no patient records.",
  robots: { index: false, follow: false },
};
export default function RootLayout({ children }: { children: React.ReactNode }) {
  return <html lang="en" suppressHydrationWarning><body>{children}</body></html>;
}
