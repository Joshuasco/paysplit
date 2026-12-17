import type { Metadata } from "next";
import { DM_Sans, Inter } from "next/font/google";
import type { ReactNode } from "react";
import { AppProviders } from "@/components/providers";
import "./globals.css";

const inter = Inter({
  subsets: ["latin"],
  weight: ["400", "500", "600", "700"],
  variable: "--font-inter",
  display: "swap",
});

// Modal and setup-checklist headings in the Figma use a geometric sans; DM Sans is the closest match.
const dmSans = DM_Sans({
  subsets: ["latin"],
  weight: ["400", "500", "600", "700"],
  variable: "--font-dm-sans",
  display: "swap",
});

export const metadata: Metadata = {
  title: "PaySplit | Automated Salary Partitioning & Financial Clarity",
  description:
    "We automate salary partitions that ignite financial clarity. Automatically split incoming salary into Wallets and Beneficiaries.",
};

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="en" className={`${inter.variable} ${dmSans.variable}`}>
      <body className="min-h-screen bg-[#fbfdff] text-[#101828]">
        <a href="#main-content" className="visually-hidden fixed left-4 top-4 z-50 rounded-lg bg-[#33A7F5] px-4 py-2 text-sm font-medium text-white">
          Skip to main content
        </a>
        <AppProviders>{children}</AppProviders>
      </body>
    </html>
  );
}
