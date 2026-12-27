# Contributing to `corridor-radar`

Thanks for helping make cross-border money on Stellar more transparent!

## Local Setup

```bash
cp .env.example .env
pnpm install
pnpm run dev:api
# In a second terminal:
pnpm run dev:web
```

## Checks Before Opening a PR

```bash
pnpm run format:check
pnpm run lint
pnpm run typecheck
pnpm test
pnpm run build
```
