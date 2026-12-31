# corridor-radar

**"Skyscanner" for Cross-Border Cash on Stellar** — compare true end-to-end net amount received, **hidden FX spreads vs. oracle mid-market**, fees, settlement speed, and anchor reliability across live Stellar mainnet anchors, multi-dollar stablecoins, DEX venues, and optional cross-chain bridge hops, with standards-compliant **SEP-7** and **SEP-24** wallet/anchor handoffs (no custody).

---

## Why This Exists

Moving money across borders on Stellar involves different SEP-6/24/38 anchors, hidden FX spreads behind "$0 fee" marketing, varying limits, and uneven reliability. **`corridor-radar`** gives both everyday users and AI agents a neutral, auditable, self-hostable comparison engine showing:

- **Exact net amount received** after bridge, on-ramp, FX, and off-ramp fees.
- **Hidden FX spread in basis points (`spreadBps`)** against live mid-market oracle rates.
- **Rolling anchor reliability scores (0–100)** computed from live SEP-1 `stellar.toml` probes.
- **One-click handoff** via **SEP-7** (`web+stellar:pay`) URIs, live **SEP-24** endpoints, and **Stellar.Expert** asset verification links.

See [`docs/ARCHITECTURE.md`](docs/ARCHITECTURE.md) for scoring formulas and adapter extension guides.

---

## Architecture

```mermaid
flowchart LR
  WEB["apps/web<br/>(Next.js: /, /anchors, /alerts)"] --> API["apps/api<br/>(Express + OpenAPI 3.1 + /metrics)"]
  API --> CORE["packages/core<br/>(Route Engine, Scorer, Adapters)"]
  PROBE["AnchorProber<br/>(SEP-1 Uptime + Rate Alerts)"] --> CORE
  PROBE --> DB[(SQLite / PostgreSQL)]
  API --> DB
  CORE --> ORACLE["OracleAdapter<br/>(Reflector Soroban / Pyth / OpenER / Indicative)"]
  CORE --> FX["FxVenueAdapter<br/>(SEP-38 + Soroswap + Horizon SDEX)"]
  CORE --> BRIDGE["Cross-Chain Bridges<br/>(Allbridge Core / Axelar / LayerZero)"]
```

---

## Features

- **Live FX spread detection (`spreadBps`)** — `ReflectorOracleAdapter` (direct Soroban RPC SEP-40 `lastprice` or HTTP proxy), `PythOracleAdapter` (`PYTH_HERMES_URL`), `OpenErApiOracleAdapter` (`OPEN_ER_API_URL`), and `IndicativeOracleAdapter` fallback.
- **Multi-dollar & fiat token routing** — registry supports `USDC`, `EURC`, `yUSDC`, `PYUSD`, `USDT0`, `USDe`, `MGUSD`, `YLDS`, plus mainnet fiat tokens (`NGNC`, `GHSC`, `KESC`, `BRL`, `ARST`).
- **Cross-chain entry/exit hops** — pass `sourceChain=base|arbitrum|ethereum|polygon|solana` to include `Allbridge Core` (live token-info quoting when reachable), `Axelar`, or `LayerZero` bridge fees & ETAs.
- **Pluggable FX venues** — live **SEP-38** (`/price`, `/prices`), **Soroswap Aggregator** (`SOROSWAP_API_KEY`), and **Horizon `/paths/strict-send`** adapters.
- **External anchor registry** — ships with real Stellar mainnet anchors (`ngnc.online`, `mykobo.co`, `ntokens.com`, `stellar.moneygram.com`, `ultrastellar.com`, `alfredpay.io`, `clickpesa.com`); override via `ANCHORS_CONFIG_PATH` (e.g. `./config/anchors.testnet.json`).
- **Anchor reliability & live `/info` ingestion** — periodic SEP-1 `stellar.toml` and SEP-6/24 `/info` probes persist live fees, limits, enabled currencies, uptime %, and latency.
- **Target-rate webhook alerts** — SSRF-guarded, HMAC-SHA256 signed webhooks when a corridor reaches your target effective rate.
- **Next.js web UI** — `/` (route comparison), `/anchors` (uptime & latency status), and `/alerts` (target-rate alert management).
- **Security & observability** — `X-Request-Id` correlation, rate limiting, secret redaction, Prometheus `/metrics`, OpenAPI 3.1 spec, and graceful shutdown.

---

## Quickstart

### Local (Node.js 22+)

```bash
cp .env.example .env
pnpm install
pnpm run dev:api   # http://localhost:3030
pnpm run dev:web   # http://localhost:3001
```

Web pages:

- `http://localhost:3001/` — Compare routes (`Best Value`, `Fastest`, `Most Reliable`)
- `http://localhost:3001/anchors` — Anchor reliability, uptime %, latency, SEP support, and 30-day FX spread charts
- `http://localhost:3001/alerts` — Create and manage target-rate webhook alerts

### Docker Compose (API)

```bash
cp .env.example .env
docker compose up -d --build
```

---

## Configuration

| Variable                   | Default                                                    | Description                                                          |
| -------------------------- | ---------------------------------------------------------- | -------------------------------------------------------------------- |
| `PORT`                     | `3030`                                                     | HTTP server port                                                     |
| `NODE_ENV`                 | `development`                                              | `development`, `test`, or `production`                               |
| `LOG_LEVEL`                | `info`                                                     | Pino log level                                                       |
| `DB_DRIVER`                | `sqlite`                                                   | `sqlite` or `postgres` (sync bootstrap currently requires `sqlite`)  |
| `SQLITE_PATH`              | `./data/corridor-radar.db`                                 | SQLite database file path                                            |
| `DATABASE_URL`             | _(empty)_                                                  | PostgreSQL connection string (for `PostgresRepository`)              |
| `HORIZON_URL`              | `https://horizon.stellar.org`                              | Horizon endpoint for strict-send path payments                       |
| `SOROBAN_RPC_URL`          | `https://rpc.mainnet.stellar.org`                          | Soroban RPC endpoint for direct Reflector SEP-40 queries             |
| `REFLECTOR_FX_CONTRACT_ID` | `CBKGPWGKSKZF52CFHMTRR23TBWTPMRDIYZ4O2P5VS65BMHYH4DXMCJZC` | Reflector Mainnet FX Pulse Oracle contract ID                        |
| `PYTH_HERMES_URL`          | `https://hermes.pyth.network`                              | Pyth Hermes endpoint for live mid-market FX rates                    |
| `OPEN_ER_API_URL`          | `https://open.er-api.com/v6/latest/USD`                    | Keyless live FX oracle fallback for emerging-market currencies       |
| `REFLECTOR_ORACLE_URL`     | _(empty)_                                                  | Optional Reflector HTTP proxy (overrides Soroban RPC when set)       |
| `SOROSWAP_API_KEY`         | _(empty)_                                                  | Optional Soroswap Aggregator API key (`api.soroswap.finance`)        |
| `SOROSWAP_API_URL`         | `https://api.soroswap.finance`                             | Soroswap Aggregator API base URL                                     |
| `ANCHORS_CONFIG_PATH`      | _(empty)_                                                  | Optional custom JSON registry (e.g. `./config/anchors.testnet.json`) |
| `PROBE_INTERVAL_MS`        | `300000`                                                   | Background anchor probe interval (ms)                                |
| `API_KEY`                  | _(empty)_                                                  | Optional `x-api-key` required on alert mutations                     |
| `ALLOW_PRIVATE_WEBHOOKS`   | `false`                                                    | Set `true` only in isolated local dev                                |
| `RATE_LIMIT_WINDOW_MS`     | `60000`                                                    | Rate limiter window (ms)                                             |
| `RATE_LIMIT_MAX_REQUESTS`  | `120`                                                      | Max requests per IP per window (health probes exempt)                |
| `NEXT_PUBLIC_API_URL`      | `http://localhost:3030`                                    | API base URL used by `apps/web`                                      |

---

## REST API Reference

Full schema: [`openapi.yaml`](openapi.yaml).

| Method & Path                     | Description                                               |
| --------------------------------- | --------------------------------------------------------- |
| `GET /api/v1/health/live`         | Liveness probe                                            |
| `GET /api/v1/health/ready`        | Readiness probe (checks database connectivity)            |
| `GET /metrics`                    | Prometheus metrics (`corridor_radar_route_queries_total`) |
| `GET /api/v1/assets`              | Supported stablecoins & cross-chain bridge options        |
| `GET /api/v1/corridors`           | Supported remittance & FX corridors                       |
| `GET /api/v1/routes`              | Ranked routes (`?from=&to=&amount=&sourceChain=&sort=`)   |
| `GET /api/v1/anchors`             | All anchors with live reliability metrics                 |
| `GET /api/v1/anchors/:id`         | Anchor details and recent probe history                   |
| `GET /api/v1/anchors/:id/history` | Anchor 30-day reliability, probe & quote history          |
| `GET /api/v1/history`             | Corridor/anchor quote & FX spread history (`?days=30`)    |
| `GET /api/v1/alerts`              | List target-rate alerts (secrets redacted)                |
| `POST /api/v1/alerts`             | Create an SSRF-guarded target-rate webhook alert          |
| `DELETE /api/v1/alerts/:id`       | Delete a target-rate alert                                |

### Example Request

```bash
curl -s "http://localhost:3030/api/v1/routes?from=USD&to=NGN&amount=200&sourceChain=base&sort=best_value"
```

---

## Scripts

| Command                 | Description                                                        |
| ----------------------- | ------------------------------------------------------------------ |
| `pnpm run dev:api`      | Start Express API (`:3030`)                                        |
| `pnpm run dev:web`      | Start Next.js UI (`:3001`)                                         |
| `pnpm run build`        | Build all workspace packages (`core`, `api`, `web`)                |
| `pnpm run typecheck`    | Build `@corridor-radar/core` and type-check all workspace packages |
| `pnpm run lint`         | Run ESLint with `--max-warnings=0`                                 |
| `pnpm run format:check` | Check Prettier formatting                                          |
| `pnpm test`             | Run Jest unit & API tests                                          |
| `pnpm run lint:openapi` | Validate `openapi.yaml` with Redocly                               |

---

## Contributing & Security

- Contributions: see [`CONTRIBUTING.md`](CONTRIBUTING.md) and [`CODE_OF_CONDUCT.md`](CODE_OF_CONDUCT.md)
- Security reports: see [`SECURITY.md`](SECURITY.md)

## License

Licensed under the [MIT License](LICENSE).
