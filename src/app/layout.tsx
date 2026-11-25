import type { Metadata, Viewport } from "next";
import { GeistSans } from "geist/font/sans";
import { GeistMono } from "geist/font/mono";
import { Roboto } from "next/font/google";
import "./globals.css";

/** Roboto is only for the logo wordmark. */
const roboto = Roboto({ subsets: ["latin"], weight: ["400", "700"], variable: "--font-roboto", display: "swap" });

export const metadata: Metadata = { title: "Reconnect", description: "Reconnect by ReStructure AI", robots: { index: false, follow: false } };
export const viewport: Viewport = { width: "device-width", initialScale: 1, themeColor: "#F4F3F0" };

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en" className={`${GeistSans.variable} ${GeistMono.variable} ${roboto.variable}`}>
      <body className="min-h-screen">{children}</body>
    </html>
  );
}
