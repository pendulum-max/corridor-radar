"use client";

import { useEffect, useState } from "react";

interface AnchorStatus {
  id: string;
  name: string;
  domain: string;
  regions: string[];
  supportedSep: string[];
  withdrawAssets: string[];
  typicalEtaMinutes: number;
  reliability: {
    score: number;
    uptimePct: number;
    medianLatencyMs: number | null;
    sampleCount: number;
  };
}

interface QuoteHistoryItem {
  id: string;
  corridorId: string;
  anchorId: string;
  spreadBps: number;
  recordedAt: string;
}

const API_BASE = process.env.NEXT_PUBLIC_API_URL ?? "http://localhost:3030";

function Sparkline({ values }: { values: number[] }) {
  if (values.length < 2) {
    return (
      <div style={{ color: "var(--muted)", fontSize: "0.8rem" }}>
        Waiting for more historical probe samples…
      </div>
    );
  }
  const width = 260;
  const height = 48;
  const min = Math.min(...values);
  const max = Math.max(...values);
  const range = max - min || 1;
  const points = values
    .map((v, i) => {
      const x = (i / (values.length - 1)) * width;
      const y = height - ((v - min) / range) * (height - 8) - 4;
      return `${x.toFixed(1)},${y.toFixed(1)}`;
    })
    .join(" ");

  return (
    <svg
      width={width}
      height={height}
      viewBox={`0 0 ${width} ${height}`}
      aria-label="30-day spread"
    >
      <polyline fill="none" stroke="var(--accent)" strokeWidth="2" points={points} />
    </svg>
  );
}

export default function AnchorsPage() {
  const [anchors, setAnchors] = useState<AnchorStatus[]>([]);
  const [spreadHistory, setSpreadHistory] = useState<Record<string, number[]>>({});
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    Promise.all([
      fetch(`${API_BASE}/api/v1/anchors`).then((res) => {
        if (!res.ok) throw new Error(`API returned HTTP ${res.status}`);
        return res.json() as Promise<{ data?: AnchorStatus[] }>;
      }),
      fetch(`${API_BASE}/api/v1/history?days=30`).then((res) =>
        res.ok ? (res.json() as Promise<{ data?: QuoteHistoryItem[] }>) : { data: [] },
      ),
    ])
      .then(([anchorsRes, historyRes]) => {
        setAnchors(anchorsRes.data ?? []);
        const grouped: Record<string, number[]> = {};
        for (const item of [...(historyRes.data ?? [])].reverse()) {
          const list = grouped[item.anchorId] ?? [];
          list.push(item.spreadBps);
          grouped[item.anchorId] = list;
        }
        setSpreadHistory(grouped);
      })
      .catch((err: unknown) =>
        setError(err instanceof Error ? err.message : "Failed to load anchors"),
      );
  }, []);

  return (
    <main className="container">
      <section className="hero">
        <h1>Anchor Reliability & 30-Day Spreads</h1>
        <p>
          Live SEP-1 uptime, median latency, corridor coverage, and historical FX spread trends.
        </p>
      </section>

      {error && <p style={{ color: "var(--bad)" }}>{error}</p>}

      <section className="route-list">
        {anchors.map((anchor) => (
          <article key={anchor.id} className="panel route-card">
            <div className="route-head">
              <div>
                <strong>{anchor.name}</strong>
                <div style={{ color: "var(--muted)", fontSize: "0.85rem" }}>{anchor.domain}</div>
              </div>
              <div className="net">{anchor.reliability.score}/100</div>
            </div>

            <div className="badges">
              <span className={`badge ${anchor.reliability.uptimePct >= 90 ? "good" : "warn"}`}>
                Uptime: {anchor.reliability.uptimePct}%
              </span>
              <span className="badge">
                Latency:{" "}
                {anchor.reliability.medianLatencyMs !== null
                  ? `${anchor.reliability.medianLatencyMs}ms`
                  : "baseline"}
              </span>
              <span className="badge">Probes: {anchor.reliability.sampleCount}</span>
              <span className="badge">ETA: ~{anchor.typicalEtaMinutes} min</span>
            </div>

            <div>
              <div style={{ color: "var(--muted)", fontSize: "0.75rem", marginBottom: "0.25rem" }}>
                30-day FX spread trend (bps)
              </div>
              <Sparkline values={spreadHistory[anchor.id] ?? []} />
            </div>

            <div className="hops">
              <span>Corridors: {anchor.withdrawAssets.join(", ")}</span>
              <span>•</span>
              <span>SEPs: {anchor.supportedSep.join(", ")}</span>
            </div>
          </article>
        ))}
      </section>
    </main>
  );
}
