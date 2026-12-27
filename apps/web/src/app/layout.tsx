import type { Metadata } from "next";
import Link from "next/link";
import "./globals.css";

export const metadata: Metadata = {
  title: "corridor-radar — Skyscanner for Cross-Border Cash on Stellar",
  description:
    "Compare true net amount received, hidden FX spreads vs. oracle mid-market, fees, speed, and anchor reliability across Stellar corridors.",
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en">
      <body>
        <header className="nav">
          <div className="nav-inner">
            <Link href="/" className="brand">
              corridor-radar
            </Link>
            <nav className="nav-links">
              <Link href="/">Compare Routes</Link>
              <Link href="/anchors">Anchor Status</Link>
              <Link href="/alerts">Rate Alerts</Link>
            </nav>
          </div>
        </header>
        {children}
      </body>
    </html>
  );
}
