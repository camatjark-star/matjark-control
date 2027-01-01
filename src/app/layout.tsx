import type { Metadata, Viewport } from "next";
import { GlobalImportJobProvider } from "@/components/admin/global-import-job-provider";
import "./globals.css";

export const metadata: Metadata = {
  title: { default: "متجرك | الإدارة والتجار", template: "%s | متجرك | الإدارة والتجار" },
  description: "بوابة متجرك المستقلة",
  manifest: "/manifest.webmanifest",
  icons: {
    icon: [
      { url: "/favicon.ico", type: "image/x-icon" },
      { url: "/icons/icon-32x32.png", sizes: "32x32", type: "image/png" },
    ],
    apple: [{ url: "/apple-touch-icon.png", sizes: "180x180", type: "image/png" }],
  },
  robots: { index: false, follow: false },
};
export const viewport: Viewport = { width: "device-width", initialScale: 1, themeColor: "#ffffff" };

export default function RootLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  // Browser extensions can add attributes to root elements before hydration.
  // Keep only the root nodes tolerant of those external mutations.
  return <html lang="ar" dir="rtl" suppressHydrationWarning><body suppressHydrationWarning><GlobalImportJobProvider>{children}</GlobalImportJobProvider></body></html>;
}
