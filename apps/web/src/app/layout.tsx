import type { Metadata } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: "corridor-radar — Skyscanner for Cross-Border Cash on Stellar",
  description:
    "Compare true net amount received, hidden FX spreads vs. oracle mid-market, fees, speed, and anchor reliability across Stellar corridors.",
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en">
      <body>{children}</body>
    </html>
  );
}
