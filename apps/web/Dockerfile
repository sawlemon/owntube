# Build from the repo root (workspace context):
#   docker build -f apps/web/Dockerfile -t owntube .
# Run:  docker compose up
#
# Multi-stage build:
#   builder: full workspace install (dev deps + native build toolchain) and the
#            Next.js production build, emitting `.next/standalone` with traced
#            runtime dependencies (including the native better-sqlite3/bcrypt
#            addons), plus a plain-JS compiled startup migration runner.
#   runner:  minimal Node runtime with only the standalone server, static/public
#            assets, SQL migrations, compiled migrate script, and the runtime
#            tools needed by backups (python3) and playback hooks (curl).

FROM node:24-bookworm-slim AS base
WORKDIR /app
ENV COREPACK_ENABLE_DOWNLOAD_PROMPT=0
ENV NEXT_TELEMETRY_DISABLED=1
RUN corepack enable && corepack prepare pnpm@9.15.9 --activate

# ── Builder ───────────────────────────────────────────────────────────────────
FROM base AS builder
WORKDIR /app

# Compiler toolchain for native modules (better-sqlite3); never copied to runner.
RUN apt-get update \
  && apt-get install -y --no-install-recommends python3 make g++ \
  && rm -rf /var/lib/apt/lists/*

# Install only the web workspace (and its deps) from the root lockfile.
COPY pnpm-workspace.yaml pnpm-lock.yaml package.json ./
COPY apps/web/package.json apps/web/package.json
# Workspace packages the web app depends on (@owntube/brand-icon, @owntube/contracts).
COPY packages/brand-icon/package.json packages/brand-icon/package.json
COPY packages/contracts/package.json packages/contracts/package.json
RUN pnpm install --frozen-lockfile --filter web...

COPY packages/brand-icon packages/brand-icon
COPY packages/contracts packages/contracts
COPY apps/web apps/web

WORKDIR /app/apps/web
RUN pnpm run build

# The app applies pending SQL migrations before serving. Compile the migration
# script (and its SQL runner) to plain CommonJS so the runner image does not
# need pnpm, tsx or TypeScript. Output: .migrate/scripts/migrate.js.
RUN pnpm exec tsc scripts/migrate.ts \
  --outDir .migrate \
  --module commonjs \
  --moduleResolution node \
  --target ES2022 \
  --esModuleInterop \
  --skipLibCheck \
  --noEmit false \
  --types node

# ── Runner ────────────────────────────────────────────────────────────────────
FROM node:24-bookworm-slim AS runner
WORKDIR /app

# curl: the playback hooks contract (OWNTUBE_HOOKS_DIR) promises shell
# scripts can talk to the outside world — see hooks/README.md.
# python3: restic SQLite backups run `docker exec app python3 -I -` against
# /app/apps/web/data. ca-certificates supports outbound HTTPS.
RUN apt-get update \
  && apt-get install -y --no-install-recommends python3 curl ca-certificates \
  && rm -rf /var/lib/apt/lists/*

ENV NODE_ENV=production
ENV DATABASE_PATH=/app/apps/web/data/owntube.db
ENV PORT=3000
ENV HOSTNAME=0.0.0.0

# Next standalone server + minimal traced node_modules. The monorepo layout is
# preserved, so the entrypoint is /app/apps/web/server.js and pnpm's relative
# symlinks in /app/node_modules resolve native better-sqlite3 and bcrypt.
COPY --from=builder /app/apps/web/.next/standalone ./
# Browser assets are not part of standalone output; place them next to server.js.
COPY --from=builder /app/apps/web/.next/static ./apps/web/.next/static
COPY --from=builder /app/apps/web/public ./apps/web/public
# SQL migrations are read at startup by the migrate script and at runtime by
# the app's DB client (relative to cwd, which stays /app/apps/web).
COPY --from=builder /app/apps/web/src/server/db/migrations ./apps/web/src/server/db/migrations
COPY --from=builder /app/apps/web/.migrate ./apps/web/.migrate

RUN mkdir -p /app/apps/web/data

WORKDIR /app/apps/web
EXPOSE 3000

CMD ["sh", "-c", "node .migrate/scripts/migrate.js && node server.js"]
