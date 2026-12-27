FROM node:22-slim AS builder
WORKDIR /app
RUN apt-get update && apt-get install -y --no-install-recommends python3 make g++ \
  && rm -rf /var/lib/apt/lists/*
RUN corepack enable

COPY package.json pnpm-lock.yaml pnpm-workspace.yaml tsconfig.base.json ./
COPY packages/core/package.json packages/core/
COPY apps/api/package.json apps/api/
COPY apps/web/package.json apps/web/
RUN pnpm install --frozen-lockfile

COPY packages/core packages/core
COPY apps/api apps/api
RUN pnpm --filter @corridor-radar/core build && pnpm --filter @corridor-radar/api build

FROM node:22-slim AS runner
WORKDIR /app
ENV NODE_ENV=production
RUN corepack enable
COPY --from=builder /app /app
RUN mkdir -p /app/data && chown -R node:node /app
USER node
EXPOSE 3030
CMD ["node", "apps/api/dist/index.js"]
