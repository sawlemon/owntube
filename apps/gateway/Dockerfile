# Build from the repo root (workspace context):
#   docker build -f apps/gateway/Dockerfile -t owntube-gateway .
# The gateway runs its TypeScript directly on Node's type stripping: no build step.

FROM node:24-bookworm-slim AS deps
WORKDIR /app
ENV COREPACK_ENABLE_DOWNLOAD_PROMPT=0
RUN corepack enable && corepack prepare pnpm@9.15.9 --activate
COPY pnpm-workspace.yaml pnpm-lock.yaml package.json ./
COPY apps/gateway/package.json apps/gateway/package.json
COPY packages/youtube/package.json packages/youtube/package.json
COPY packages/playback/package.json packages/playback/package.json
COPY packages/contracts/package.json packages/contracts/package.json
RUN pnpm install --frozen-lockfile --prod --filter gateway...

FROM node:24-bookworm-slim AS browser
ARG TARGETARCH
ARG LIGHTPANDA_VERSION=1.0.11
RUN apt-get update && apt-get install -y --no-install-recommends ca-certificates curl \
  && rm -rf /var/lib/apt/lists/*
RUN set -eux; \
  case "${TARGETARCH}" in \
    amd64) asset=lightpanda-x86_64-linux; sha256=8734662871929c56651670a4ce382d5a08e8aa701db5cff333fff8296a1ec120 ;; \
    arm64) asset=lightpanda-aarch64-linux; sha256=8b0f4797f8a9f90bcfa8e76b7bf05603395df282cd9fd171df0d522a792de43e ;; \
    *) echo "unsupported architecture: ${TARGETARCH}" >&2; exit 1 ;; \
  esac; \
  curl -fsSL "https://github.com/lightpanda-io/browser/releases/download/${LIGHTPANDA_VERSION}/${asset}" \
    -o /tmp/lightpanda; \
  echo "${sha256}  /tmp/lightpanda" | sha256sum -c -; \
  install -m 0755 /tmp/lightpanda /usr/local/bin/lightpanda; \
  rm /tmp/lightpanda

FROM node:24-bookworm-slim
WORKDIR /app
ENV NODE_ENV=production \
  LIGHTPANDA_DISABLE_TELEMETRY=true
# Lightpanda (a small headless browser over CDP) is started lazily by the
# gateway for BotGuard PO tokens; no Chromium or separate browser daemon.
RUN apt-get update && apt-get install -y --no-install-recommends ca-certificates \
  && rm -rf /var/lib/apt/lists/*
COPY --from=browser /usr/local/bin/lightpanda /usr/local/bin/lightpanda
COPY --from=deps /app /app
COPY tsconfig.node.json ./
COPY packages/youtube/src packages/youtube/src
COPY packages/playback/src packages/playback/src
COPY packages/contracts/src packages/contracts/src
COPY apps/gateway/src apps/gateway/src
# Caches (metadata, images, progressive layouts) live here; a named volume
# mounted on it takes this ownership. A bind mount keeps the host's: make it
# the node user's (uid 1000; under userns-remap the host uid it maps to, e.g.
# 101000 on naggon), or the gateway exits with EACCES on /data/cache.
RUN mkdir -p /data && chown node:node /data
USER node
WORKDIR /app/apps/gateway
EXPOSE 8080
HEALTHCHECK --interval=30s --timeout=5s --retries=2 \
  CMD ["node", "-e", "fetch('http://127.0.0.1:8080/healthz').then(r=>process.exit(r.ok?0:1),()=>process.exit(1))"]
CMD ["node", "src/main.ts"]
