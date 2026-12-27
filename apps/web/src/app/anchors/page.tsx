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

const API_BASE = process.env.NEXT_PUBLIC_API_URL ?? "http://localhost:3030";

export default function AnchorsPage() {
  const [anchors, setAnchors] = useState<AnchorStatus[]>([]);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    fetch(`${API_BASE}/api/v1/anchors`)
      .then((res) => {
        if (!res.ok) throw new Error(`API returned HTTP ${res.status}`);
        return res.json() as Promise<{ data?: AnchorStatus[] }>;
      })
      .then((json) => setAnchors(json.data ?? []))
      .catch((err: unknown) =>
        setError(err instanceof Error ? err.message : "Failed to load anchors"),
      );
  }, []);

  return (
    <main className="container">
      <section className="hero">
        <h1>Anchor Reliability & Status</h1>
        <p>Live SEP-1 uptime, median latency, and corridor coverage across Stellar anchors.</p>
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
