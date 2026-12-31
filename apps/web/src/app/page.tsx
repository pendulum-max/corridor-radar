"use client";

import { useEffect, useState } from "react";

interface RouteHop {
  step: number;
  kind: string;
  provider: string;
  fromAsset: string;
  toAsset: string;
  feeAmount: number;
}

interface RouteQuote {
  id: string;
  from: string;
  to: string;
  stablecoinUsed: string;
  netReceived: number;
  effectiveRate: number;
  midMarketRate: number;
  spreadBps: number;
  totalFeesInSource: number;
  etaMinutes: number;
  fxVenue: string;
  bridgeUsed: string | null;
  offRampAnchorName: string;
  dataSource: string;
  score: number;
  reliability: { score: number; uptimePct: number };
  hops: RouteHop[];
  handoff: {
    anchorUrl: string;
    sep24Endpoint: string | null;
    sep7Uri: string;
    stellarExpertUrl: string | null;
  };
}

const API_BASE = process.env.NEXT_PUBLIC_API_URL ?? "http://localhost:3030";
const DEST_OPTIONS = [
  "NGN",
  "KES",
  "GHS",
  "BRL",
  "ARS",
  "MXN",
  "PHP",
  "INR",
  "USD",
  "USDC",
  "EURC",
];
const SOURCE_CHAINS = ["stellar", "base", "arbitrum", "ethereum", "polygon", "solana"];
const SORT_MODES = [
  { id: "best_value", label: "Best Value" },
  { id: "fastest", label: "Fastest" },
  { id: "most_reliable", label: "Most Reliable" },
] as const;

export default function HomePage() {
  const [from, setFrom] = useState("USD");
  const [to, setTo] = useState("NGN");
  const [amount, setAmount] = useState("200");
  const [sourceChain, setSourceChain] = useState("stellar");
  const [sort, setSort] = useState<(typeof SORT_MODES)[number]["id"]>("best_value");
  const [routes, setRoutes] = useState<RouteQuote[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    const controller = new AbortController();
    async function load() {
      setLoading(true);
      setError(null);
      try {
        const params = new URLSearchParams({ from, to, amount, sourceChain, sort });
        const res = await fetch(`${API_BASE}/api/v1/routes?${params.toString()}`, {
          signal: controller.signal,
        });
        if (!res.ok) throw new Error(`API returned HTTP ${res.status}`);
        const json = (await res.json()) as { data?: RouteQuote[] };
        setRoutes(json.data ?? []);
      } catch (err) {
        if ((err as Error).name !== "AbortError") {
          setError(err instanceof Error ? err.message : "Failed to fetch routes");
        }
      } finally {
        setLoading(false);
      }
    }
    void load();
    return () => controller.abort();
  }, [from, to, amount, sourceChain, sort]);

  return (
    <main className="container">
      <section className="hero">
        <h1>corridor-radar</h1>
        <p>
          Skyscanner for Cross-Border Cash on Stellar — compare true net amount received, oracle FX
          spreads, settlement speed, and anchor reliability.
        </p>
      </section>

      <section className="panel controls">
        <label>
          Send Amount
          <input type="number" min="1" value={amount} onChange={(e) => setAmount(e.target.value)} />
        </label>
        <label>
          From
          <select value={from} onChange={(e) => setFrom(e.target.value)}>
            {["USD", "EUR", "USDC", "PYUSD", "USDT0"].map((c) => (
              <option key={c} value={c}>
                {c}
              </option>
            ))}
          </select>
        </label>
        <label>
          To
          <select value={to} onChange={(e) => setTo(e.target.value)}>
            {DEST_OPTIONS.map((c) => (
              <option key={c} value={c}>
                {c}
              </option>
            ))}
          </select>
        </label>
        <label>
          Source Chain
          <select value={sourceChain} onChange={(e) => setSourceChain(e.target.value)}>
            {SOURCE_CHAINS.map((c) => (
              <option key={c} value={c}>
                {c}
              </option>
            ))}
          </select>
        </label>
      </section>

      <div className="tabs">
        {SORT_MODES.map((mode) => (
          <button
            key={mode.id}
            type="button"
            className={`tab ${sort === mode.id ? "active" : ""}`}
            onClick={() => setSort(mode.id)}
          >
            {mode.label}
          </button>
        ))}
      </div>

      {loading && <p>Comparing routes…</p>}
      {error && <p style={{ color: "var(--bad)" }}>{error}</p>}

      <section className="route-list">
        {routes.map((route) => (
          <article key={route.id} className="panel route-card">
            <div className="route-head">
              <div>
                <strong>{route.offRampAnchorName}</strong>
                <div style={{ color: "var(--muted)", fontSize: "0.85rem" }}>
                  via {route.stablecoinUsed} · {route.fxVenue}
                  {route.bridgeUsed ? ` · bridge: ${route.bridgeUsed}` : ""}
                </div>
              </div>
              <div className="net">
                {route.netReceived.toLocaleString()} {route.to}
              </div>
            </div>

            <div className="badges">
              <span className={`badge ${route.spreadBps <= 150 ? "good" : "warn"}`}>
                Spread vs oracle: {route.spreadBps} bps
              </span>
              <span className="badge">ETA: ~{route.etaMinutes} min</span>
              <span className="badge">
                Reliability: {route.reliability.score}/100 ({route.reliability.uptimePct}%)
              </span>
              <span className="badge">Source: {route.dataSource}</span>
              <span className="badge">Fees: ${route.totalFeesInSource}</span>
              {route.handoff.sep24Endpoint && <span className="badge good">SEP-24 Live</span>}
            </div>

            <div className="hops">
              {route.hops.map((hop, idx) => (
                <span key={hop.step}>
                  {hop.fromAsset} → {hop.toAsset} ({hop.provider})
                  {idx < route.hops.length - 1 ? "  •  " : ""}
                </span>
              ))}
            </div>

            <div className="handoff">
              <a
                className="btn primary"
                href={route.handoff.anchorUrl}
                target="_blank"
                rel="noreferrer"
              >
                Open Anchor
              </a>
              <a className="btn" href={route.handoff.sep7Uri}>
                Pay via SEP-7 Wallet
              </a>
              {route.handoff.stellarExpertUrl && (
                <a
                  className="btn"
                  href={route.handoff.stellarExpertUrl}
                  target="_blank"
                  rel="noreferrer"
                >
                  Verify Asset
                </a>
              )}
            </div>
          </article>
        ))}
      </section>
    </main>
  );
}
