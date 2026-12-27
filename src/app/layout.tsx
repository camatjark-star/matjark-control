import type { Metadata, Viewport } from "next";
import "./globals.css";

export const metadata: Metadata = { title: { default: "متجرك | الإدارة والتجار", template: "%s | متجرك | الإدارة والتجار" }, description: "بوابة متجرك المستقلة", manifest: "/manifest.webmanifest", robots: { index: false, follow: false } };
export const viewport: Viewport = { width: "device-width", initialScale: 1, themeColor: "#ffffff" };

export default function RootLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  // Browser extensions can add attributes to root elements before hydration.
  // Keep only the root nodes tolerant of those external mutations.
  return <html lang="ar" dir="rtl" suppressHydrationWarning><body suppressHydrationWarning>{children}</body></html>;
}
