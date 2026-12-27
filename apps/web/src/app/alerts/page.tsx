"use client";

import { useEffect, useState } from "react";

interface RateAlert {
  id: string;
  fromCurrency: string;
  toCurrency: string;
  targetRate: number;
  webhookUrl: string;
  lastTriggeredAt: string | null;
  createdAt: string;
}

const API_BASE = process.env.NEXT_PUBLIC_API_URL ?? "http://localhost:3030";

export default function AlertsPage() {
  const [alerts, setAlerts] = useState<RateAlert[]>([]);
  const [fromCurrency, setFromCurrency] = useState("USD");
  const [toCurrency, setToCurrency] = useState("NGN");
  const [targetRate, setTargetRate] = useState("1580");
  const [webhookUrl, setWebhookUrl] = useState("");
  const [statusMsg, setStatusMsg] = useState<string | null>(null);

  async function refresh() {
    const res = await fetch(`${API_BASE}/api/v1/alerts`);
    if (res.ok) {
      const json = (await res.json()) as { data?: RateAlert[] };
      setAlerts(json.data ?? []);
    }
  }

  useEffect(() => {
    void refresh();
  }, []);

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setStatusMsg(null);
    const res = await fetch(`${API_BASE}/api/v1/alerts`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        fromCurrency,
        toCurrency,
        targetRate: Number(targetRate),
        webhookUrl,
      }),
    });
    const json = (await res.json()) as { error?: string };
    if (!res.ok) {
      setStatusMsg(json.error ?? `HTTP ${res.status}`);
      return;
    }
    setWebhookUrl("");
    setStatusMsg("Alert created.");
    await refresh();
  }

  async function handleDelete(id: string) {
    await fetch(`${API_BASE}/api/v1/alerts/${id}`, { method: "DELETE" });
    await refresh();
  }

  return (
    <main className="container">
      <section className="hero">
        <h1>Target-Rate Alerts</h1>
        <p>Receive an HMAC-signed webhook when a corridor reaches your target effective FX rate.</p>
      </section>

      <form className="panel controls" onSubmit={(e) => void handleSubmit(e)}>
        <label>
          From
          <input value={fromCurrency} onChange={(e) => setFromCurrency(e.target.value)} required />
        </label>
        <label>
          To
          <input value={toCurrency} onChange={(e) => setToCurrency(e.target.value)} required />
        </label>
        <label>
          Target Rate
          <input
            type="number"
            step="any"
            value={targetRate}
            onChange={(e) => setTargetRate(e.target.value)}
            required
          />
        </label>
        <label>
          Webhook URL
          <input
            type="url"
            placeholder="https://example.com/hook"
            value={webhookUrl}
            onChange={(e) => setWebhookUrl(e.target.value)}
            required
          />
        </label>
        <button type="submit" className="btn primary" style={{ alignSelf: "end" }}>
          Create Alert
        </button>
      </form>

      {statusMsg && <p style={{ color: "var(--muted)" }}>{statusMsg}</p>}

      <section className="route-list">
        {alerts.map((alert) => (
          <article key={alert.id} className="panel route-card">
            <div className="route-head">
              <div>
                <strong>
                  {alert.fromCurrency} → {alert.toCurrency} ≥ {alert.targetRate}
                </strong>
                <div style={{ color: "var(--muted)", fontSize: "0.85rem" }}>{alert.webhookUrl}</div>
              </div>
              <button type="button" className="btn" onClick={() => void handleDelete(alert.id)}>
                Delete
              </button>
            </div>
          </article>
        ))}
      </section>
    </main>
  );
}
