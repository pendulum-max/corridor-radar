# `corridor-radar` — Architecture & Extension Guide

## 1. End-to-End Route Pipeline

Every `GET /api/v1/routes` query executes a deterministic pipeline inside `packages/core/src/aggregator.ts`:

```text
Send Amount (from, sourceChain)
  │
  ├─ 1. Optional Cross-Chain Bridge Hop (Allbridge Core / Axelar / LayerZero)
  │      queries live Allbridge token-info when reachable; subtracts bridge fee, adds ETA
  │
  ├─ 2. On-Ramp Leg
  │      applies live SEP-6/24 /info fees & limits when persisted (or anchor fallback)
  │
  ├─ 3. FX Conversion Leg (SEP-38 -> FxVenueAdapter -> Indicative)
  │      tries live SEP-38 /price, then Soroswap / Horizon /paths/strict-send; falls back to oracle * (1 - indicativeSpreadBps)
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
         attaches anchor URL, live SEP-24 endpoint, SEP-7 URI, and Stellar.Expert link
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

The API wires `CompositeOracleAdapter` in priority order **`Reflector → Pyth → OpenER → Indicative`**:

- `ReflectorOracleAdapter` (`SOROBAN_RPC_URL` + `REFLECTOR_FX_CONTRACT_ID`, or `REFLECTOR_ORACLE_URL` HTTP proxy) queries Stellar-native SEP-40 FX feeds directly on-chain.
- `PythOracleAdapter` (`PYTH_HERMES_URL`) queries live Pyth Hermes feeds (correctly handling `FX.EUR/USD` vs `FX.USD/XXX` feed orientations).
- `OpenErApiOracleAdapter` (`OPEN_ER_API_URL`) provides live keyless FX rates for emerging-market currencies (`NGN`, `KES`, `GHS`, `ARS`, etc.).
- `IndicativeOracleAdapter` provides fallback reference rates when all live feeds are unreachable.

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
