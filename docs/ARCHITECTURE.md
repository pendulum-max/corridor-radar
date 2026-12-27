# `corridor-radar` — Architecture & Extension Guide

## 1. End-to-End Route Pipeline

Every `GET /api/v1/routes` query executes a deterministic pipeline inside `packages/core/src/aggregator.ts`:

```text
Send Amount (from, sourceChain)
  │
  ├─ 1. Optional Cross-Chain Bridge Hop (Circle CCTP / Axelar / LayerZero)
  │      subtracts bridge fixed + % fee, adds bridge ETA
  │
  ├─ 2. On-Ramp Leg
  │      subtracts anchor deposit fixed + % fee
  │
  ├─ 3. FX Conversion Leg (FxVenueAdapter)
  │      tries live Horizon /paths/strict-send; falls back to oracle * (1 - indicativeSpreadBps)
  │
  ├─ 4. Off-Ramp Leg
  │      subtracts anchor withdrawal fixed + % fee
  │
  ├─ 5. Oracle Mid-Market Spread (OracleAdapter)
  │      spreadBps = round(((midMarketRate - effectiveRate) / midMarketRate) * 10000)
  │
  ├─ 6. Anchor Reliability Score (0–100)
  │      score = round(0.8 * uptimePct + 0.2 * latencyBonus)
  │
  └─ 7. Ranking & Wallet Handoff
         sorts by best_value | fastest | most_reliable
         attaches deep-links for Anchor, Varial, and MetaMask
```

### Weighted Composite Score (`most_reliable` mode)

```text
score = 0.5 * normalizedNetReceived
      + 0.3 * reliabilityScore
      + 0.2 * normalizedSpeed
```

---

## 2. Pluggable Adapters

### `OracleAdapter` (`packages/core/src/oracles/types.ts`)

Add `Reflector`, `RedStone`, or `Chainlink` by implementing:

```ts
export interface OracleAdapter {
  readonly provider: OracleProvider;
  getMidMarketRate(base: string, quote: string): Promise<OraclePriceQuote>;
}
```

The API wires `CompositeOracleAdapter` in priority order **`Reflector → Pyth → Indicative`**:

- `ReflectorOracleAdapter` (`REFLECTOR_ORACLE_URL`) supports Stellar-native FX feeds.
- `PythOracleAdapter` (`PYTH_HERMES_URL`) queries live Pyth Hermes feeds.
- `IndicativeOracleAdapter` provides fallback reference rates for unsupported pairs or network failures.

### `FxVenueAdapter` (`packages/core/src/venues/types.ts`)

Add `Curve`, `Sushi`, `AXIS`, or `Zenex` liquidity quotes by implementing:

```ts
export interface FxVenueAdapter {
  readonly venue: FxVenue;
  getQuote(sourceAsset: string, destAsset: string, amount: number): Promise<FxQuote | null>;
}
```

---

## 3. Custom Anchor Registry (`ANCHORS_CONFIG_PATH`)

Point `ANCHORS_CONFIG_PATH` at a JSON array matching `AnchorProfile`:

```json
[
  {
    "id": "my-anchor-ng",
    "name": "My Anchor (NGN)",
    "domain": "anchor.yourdomain.com",
    "homeUrl": "https://anchor.yourdomain.com/transfer",
    "regions": ["africa"],
    "supportedSep": ["SEP-1", "SEP-10", "SEP-12", "SEP-24", "SEP-38"],
    "depositAssets": ["USDC"],
    "withdrawAssets": ["NGN"],
    "depositFee": { "fixedFee": 0.5, "percentFee": 0.002, "minAmount": 10, "maxAmount": 25000 },
    "withdrawFee": { "fixedFee": 1.0, "percentFee": 0.004, "minAmount": 10, "maxAmount": 15000 },
    "typicalEtaMinutes": 6,
    "indicativeSpreadBps": 85,
    "baselineReliability": 94
  }
]
```

---

## 4. Target-Rate Alert Webhook Verification

When an alert includes a `secret`, `corridor-radar` sends:

- `X-Corridor-Timestamp`: Unix epoch seconds
- `X-Corridor-Signature`: `sha256=<hex>` where `<hex>` is `HMAC-SHA256(secret, "${timestamp}.${rawBody}")`

Verify signatures using timing-safe comparison (`crypto.timingSafeEqual`).

All alert webhook URLs are validated against SSRF targets (localhost, RFC1918, link-local, cloud metadata IPs) on both creation (`POST /api/v1/alerts`) and dispatch (`AnchorProber`). Set `ALLOW_PRIVATE_WEBHOOKS=true` only in isolated local development.
