# Base images are pinned to an exact Node version and digest, so two builds of the same
# commit get the same Node, Debian and Alpine packages. Dependabot proposes updates
# (.github/dependabot.yml); keep the three Node versions the same when merging one.

# ── Stage 1: Build dependencies ──────────────────────────────────────
# Always runs on the machine doing the build, never emulated: its outputs (the web app's
# HTML/JS/CSS and the server's JavaScript) are the same for every architecture, and the
# arm64 build under QEMU got stuck for six hours in vite's "rendering chunks" step
# (v2.2.0-beta run 41141817614). The native modules the server needs are installed per-arch
# in the prod-deps stage.
FROM --platform=$BUILDPLATFORM node:24-alpine AS deps
FROM --platform=$BUILDPLATFORM node:24.23.0-alpine@sha256:c20202e30389495313c0525dea9595a486ff2b09dda6bdf40bf95706e2498a54 AS deps

WORKDIR /app

# One store location for every pnpm command (install and rebuild), which is also the cache mount below.
ENV npm_config_store_dir=/pnpm/store

# pnpm comes from Corepack, at the version package.json names in `packageManager`: one place to change it.
# No download prompt: builds are not interactive.
ENV COREPACK_ENABLE_DOWNLOAD_PROMPT=0
RUN corepack enable

# Install dependencies first (cache layer)
COPY package.json pnpm-lock.yaml ./
# The cache mount keeps pnpm's download store between builds, so a changed lockfile
# only fetches the packages that changed.
RUN --mount=type=cache,id=pnpm-store,target=/pnpm/store \
  pnpm install --frozen-lockfile --config.strict-dep-builds=false

# Only what the Vite build reads, so a change under server/ no longer rebuilds the web app.
# vite.config.ts imports one server helper, and Vite reads every tsconfig the root one
# references, server/tsconfig.json included. Type checking is not repeated here: CI runs
# `pnpm run typecheck` and `typecheck:server` on every change (.github/workflows/ci-tests.yml).
# ── Stage 2: Web app ────────────────────────────────────────────────
# Only what the Vite build reads, so a change under server/ does not rebuild the web app.
# vite.config.ts imports one server helper, and Vite reads every tsconfig the root one
# references, server/tsconfig.json included. Type checking is not repeated here: CI runs
# `pnpm run typecheck` and `typecheck:server` on every change (.github/workflows/ci-tests.yml).
FROM deps AS web
COPY index.html vite.config.ts tsconfig.json tsconfig.app.json tsconfig.node.json ./
COPY server/tsconfig.json ./server/
COPY server/lib/stellariumCdnPath.ts ./server/lib/
COPY public/ ./public/
COPY src/ ./src/
RUN pnpm exec vite build

# ── Stage 2: Production image ───────────────────────────────────────
# ── Stage 3: Server JavaScript ──────────────────────────────────────
# Each .ts file becomes a .js file in the same place, not one bundle: the server finds its
# files (the PixInsight connector, catalog data, the frame-analysis worker) next to its own
# modules through import.meta.url, so the layout must stay as it is. tsc emits without
# checking types (--noCheck; CI checks them), source maps keep stack traces pointing at the
# TypeScript, and every file that is not TypeScript is copied beside the output.
FROM deps AS server
COPY server/ ./server/
RUN pnpm exec tsc -p server/tsconfig.json --noCheck --sourceMap --outDir /app/out/server \
  && cd server && find . -type f ! -name '*.ts' -exec cp --parents {} /app/out/server/ \;

# ── Stage 4: Production dependencies ────────────────────────────────
# Debian-slim instead of Alpine: sharp's prebuilt native binding for musl
# (@img/sharp-linuxmusl-*) is fragile to install when the lockfile was generated
# on a different platform; the glibc prebuilt that ships in the standard
# @img/sharp-linux-{arch} package "just works" on Debian. Built for the target
# architecture; only its node_modules goes into the image, so pnpm does not.
FROM node:24-bookworm-slim AS prod-deps
FROM node:24.23.0-bookworm-slim@sha256:f3690d9da7fcdea20facb2f14f08cbd0f6e442164d8b4bae44f11e850597b48f AS prod-deps
WORKDIR /app
ENV npm_config_store_dir=/pnpm/store
ENV COREPACK_ENABLE_DOWNLOAD_PROMPT=0
RUN corepack enable
COPY package.json pnpm-lock.yaml .npmrc ./
RUN --mount=type=cache,id=pnpm-store-prod,target=/pnpm/store \
  pnpm install --frozen-lockfile --prod --config.strict-dep-builds=false \
  && pnpm rebuild better-sqlite3 sharp

# ── Stage 5: Production image ───────────────────────────────────────
FROM node:24-bookworm-slim


# ── Stage 5: Production image ───────────────────────────────────────
FROM node:24.23.0-bookworm-slim@sha256:f3690d9da7fcdea20facb2f14f08cbd0f6e442164d8b4bae44f11e850597b48f

# smbclient → SMB share access, unzip → in-app plate-solver (ASTAP) installer,
# tini → PID 1: reaps the child processes the server starts (smbclient, ASTAP, unzip)
# and passes signals on. wget is no longer used by the image's own healthcheck, but
# compose files written for earlier images call it in theirs, so it stays.
# setpriv (util-linux, already in the base image) lets docker/entrypoint.sh drop root.
RUN apt-get update \
  && apt-get install -y --no-install-recommends ca-certificates smbclient unzip tini wget \
  && rm -rf /var/lib/apt/lists/*

WORKDIR /app

# Same store variable as stage 1: pnpm refuses to mix store locations within one install.
ENV npm_config_store_dir=/pnpm/store
ENV COREPACK_ENABLE_DOWNLOAD_PROMPT=0

RUN corepack enable

# Production dependencies only, exactly as locked (tsx, which runs the server, is one of them).
COPY package.json pnpm-lock.yaml .npmrc ./
RUN --mount=type=cache,id=pnpm-store-prod,target=/pnpm/store \
  pnpm install --frozen-lockfile --prod --config.strict-dep-builds=false \
  && pnpm rebuild better-sqlite3 sharp

# Copy server source (tsx runs TypeScript directly) + bundled catalog data.
# --chmod: the image runs as `node`, so a 600 file in the build context must not crash boot.
COPY --chmod=a+r package.json ./
COPY --from=prod-deps /app/node_modules ./node_modules
COPY --from=server --chmod=a+rX /app/out/server ./server
COPY --chmod=a+r CHANGELOG.md ./

# Built web app (vite outputs to releases/web/, the server expects ./dist)
COPY --from=web /app/releases/web ./dist

# Persistent data directory for settings and notes
# Owned by the image's unprivileged user, so a fresh volume is too and the
# entrypoint runs the server as that user. See docker/entrypoint.sh for how
# existing root-owned volumes and bind mounts are handled.
RUN mkdir -p /app/data && chown node:node /app/data
VOLUME ["/app/data"]

# Environment
ENV NODE_ENV=production
ENV PORT=8080
# Without this, server/lib/paths.ts still resolves DATA_DIR to /app/data (matching
# the VOLUME below) via its Docker-detection fallback, but LOGS_DIR falls through to
# the separate, non-volumed /app/logs — so server.log (including every HTTP request
# log) is silently wiped on container recreation (image update, --force-recreate)
# while the SQLite DB and settings survive. Setting DATA_DIR explicitly routes
# LOGS_DIR to /app/data/logs, inside the volume, matching macOS/Windows where logs
# live in the same durable location as the rest of the app data.
ENV DATA_DIR=/app/data

# HTTP only — the Node server serves the SPA and API directly on PORT.
EXPOSE 8080

# Asks the port the server listens on (PORT, which a compose file may change), with Node's own fetch.
HEALTHCHECK --interval=30s --timeout=5s --start-period=10s --retries=3 \
  CMD ["node", "-e", "fetch('http://127.0.0.1:' + (process.env.PORT || 8080) + '/api/v1/health').then(r => process.exit(r.ok ? 0 : 1), () => process.exit(1))"]

# Labels read by registries such as ghcr.io. VERSION and REVISION are passed by CI
# (.github/workflows/docker-publish.yml); a local build leaves them empty.
ARG VERSION=""
ARG REVISION=""
LABEL org.opencontainers.image.title="Nebulis" \
      org.opencontainers.image.description="Self-hosted library and planner for smart telescopes" \
      org.opencontainers.image.source="https://github.com/nebulis-app/nebulis" \
      org.opencontainers.image.url="https://nebulis.app" \
      org.opencontainers.image.licenses="AGPL-3.0" \
      org.opencontainers.image.version="${VERSION}" \
      org.opencontainers.image.revision="${REVISION}"

# smbclient (a separate process) does its own NTLM, and nothing in the server
# needs OpenSSL's legacy provider any more, so it is no longer enabled.
COPY docker/entrypoint.sh /usr/local/bin/nebulis-entrypoint
RUN chmod +x /usr/local/bin/nebulis-entrypoint
ENTRYPOINT ["tini", "--", "nebulis-entrypoint"]
CMD ["node", "--import", "tsx", "server/index.ts"]
CMD ["node", "--enable-source-maps", "server/index.js"]
