# ---------------------------------------------------------------------------
# deps: install the workspace (devDeps included) so native modules compile once
# ---------------------------------------------------------------------------
FROM node:22 AS deps
RUN npm i -g pnpm
WORKDIR /repo
COPY pnpm-lock.yaml pnpm-workspace.yaml .npmrc ./
COPY packages/shared/package.json ./packages/shared/package.json
COPY packages/server/package.json ./packages/server/package.json
COPY packages/client/package.json ./packages/client/package.json
COPY packages/metadata-service/package.json ./packages/metadata-service/package.json
RUN pnpm install --frozen-lockfile

# ---------------------------------------------------------------------------
# build: compile shared -> server -> client (client build also emits sw.min.js)
# ---------------------------------------------------------------------------
FROM deps AS build
WORKDIR /repo
COPY packages ./packages
RUN pnpm --filter @music-p2p/shared build \
  && pnpm --filter @music-p2p/server build \
  && pnpm --filter @music-p2p/client build

# ---------------------------------------------------------------------------
# prod: server runtime + built client bundle
# node:22-slim (glibc) so better-sqlite3/node-datachannel use prebuilt binaries
# ---------------------------------------------------------------------------
FROM node:22-slim AS prod
RUN apt-get update && apt-get install -y --no-install-recommends ca-certificates python3 make g++ \
  && rm -rf /var/lib/apt/lists/*
ENV NODE_ENV=production
WORKDIR /app
COPY pnpm-lock.yaml pnpm-workspace.yaml .npmrc ./
COPY packages/shared/package.json ./packages/shared/package.json
COPY packages/server/package.json ./packages/server/package.json
# Production-only install inside the real workspace so workspace symlinks and
# native allowBuilds (better-sqlite3, node-datachannel) resolve correctly.
RUN npm i -g pnpm && pnpm install --frozen-lockfile --prod --filter @music-p2p/server --filter @music-p2p/shared
COPY --from=build /repo/packages/shared/dist ./packages/shared/dist/
COPY --from=build /repo/packages/server/dist ./packages/server/dist/
COPY --from=build /repo/packages/client/dist ./public/
COPY docker/app-entrypoint.sh /entrypoint.sh
RUN chmod +x /entrypoint.sh
WORKDIR /app/packages/server
EXPOSE 3001
ENTRYPOINT ["/entrypoint.sh"]
CMD ["prod"]

# ---------------------------------------------------------------------------
# dev: full workspace (source, devDeps, built shared) for tsx watch + vite
# ---------------------------------------------------------------------------
FROM build AS dev
WORKDIR /repo
ENV APP_MODE=dev
COPY docker/app-entrypoint.sh /entrypoint.sh
RUN chmod +x /entrypoint.sh
ENTRYPOINT ["/entrypoint.sh"]