# corridor-radar

**"Skyscanner" for Cross-Border Cash on Stellar** — compare true end-to-end net amount received, **hidden FX spreads vs. oracle mid-market**, fees, settlement speed, and anchor reliability across Stellar anchors, multi-dollar stablecoins, DEX venues, and optional cross-chain bridge hops, with direct deep-link handoff to **Varial**, **MetaMask**, or anchors (no custody).

---

## Architecture

```mermaid
flowchart LR
  WEB["apps/web<br/>(Next.js Comparison UI)"] --> API["apps/api<br/>(Express + OpenAPI 3.1)"]
  API --> CORE["packages/core<br/>(Route Engine, Scorer, Adapters)"]
  PROBE["AnchorProber"] --> CORE
  PROBE --> DB[(SQLite / PostgreSQL)]
  API --> DB
  CORE --> ORACLE["OracleAdapter<br/>(Reflector / Pyth / RedStone / Chainlink)"]
  CORE --> FX["FxVenueAdapter<br/>(Horizon + Curve/Sushi/AXIS/Zenex)"]
  CORE --> BRIDGE["Cross-Chain Bridges<br/>(Circle CCTP / Axelar / LayerZero)"]
```

---

## Key Features

- **True FX spread detection (`spreadBps`)** — pluggable `OracleAdapter` (`Reflector`, `Pyth`, `RedStone`, `Chainlink`) exposes hidden FX markups even on "$0 fee" routes.
- **Multi-dollar routing** — registry includes `USDC`, `EURC`, `PYUSD`, `USDT0`, `USDe`, `MGUSD`, and `YLDS`.
- **Cross-chain entry/exit hops** — pass `sourceChain=base|arbitrum|ethereum|polygon|solana` to include `Circle CCTP`, `Axelar`, or `LayerZero` bridge fees & ETAs.
- **Pluggable FX venues** — live **Horizon `/paths/strict-send`** adapter with clean `FxVenueAdapter` interface for `Curve`, `Sushi`, `AXIS`, and `Zenex`.
- **Anchor reliability tracking** — background SEP-1 `stellar.toml` probes track uptime, latency, and supported SEPs, feeding live `reliability` scores (0–100).
- **Target-rate webhook alerts** — HMAC-SHA256 signed webhook notifications when a corridor's effective rate reaches your target.
- **Modern wallet handoff** — direct deep-links for anchors, **Varial** (formerly Freighter), and **MetaMask**.
- **Agent-ready JSON API** — deterministic quotes with explicit `dataSource` (`live | cached | estimated`) metadata.

---

## Quickstart

```bash
cp .env.example .env
pnpm install
pnpm run dev:api   # http://localhost:3030
pnpm run dev:web   # http://localhost:3001
```

Or run the API with Docker Compose:

```bash
cp .env.example .env
docker compose up -d --build
```

---

## REST API Surface (`/api/v1`)

Full schema: [`openapi.yaml`](openapi.yaml).

- `GET /api/v1/health/live`, `GET /api/v1/health/ready`, `GET /metrics`
- `GET /api/v1/assets` — stablecoins & cross-chain bridges
- `GET /api/v1/corridors` — supported remittance & FX corridors
- `GET /api/v1/routes?from=USD&to=NGN&amount=200&sourceChain=base&sort=best_value|fastest|most_reliable`
- `GET /api/v1/anchors`, `GET /api/v1/anchors/:id`
- `GET /api/v1/alerts`, `POST /api/v1/alerts`, `DELETE /api/v1/alerts/:id`

---

## Scripts

| Command                 | Description                           |
| ----------------------- | ------------------------------------- |
| `pnpm run dev:api`      | Run Express API in dev mode (`:3030`) |
| `pnpm run dev:web`      | Run Next.js comparison UI (`:3001`)   |
| `pnpm run build`        | Build all workspace packages          |
| `pnpm run typecheck`    | Type-check all workspace packages     |
| `pnpm run lint`         | Run ESLint with `--max-warnings=0`    |
| `pnpm run format:check` | Check Prettier formatting             |
| `pnpm test`             | Run Jest unit & API tests             |
| `pnpm run lint:openapi` | Validate `openapi.yaml` with Redocly  |

---

## License

Licensed under the [MIT License](LICENSE).
