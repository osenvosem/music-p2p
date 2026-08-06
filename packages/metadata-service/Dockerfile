FROM node:22-alpine AS build
RUN npm i -g pnpm
WORKDIR /repo
COPY pnpm-lock.yaml pnpm-workspace.yaml ./
COPY packages/shared ./packages/shared
COPY packages/metadata-service ./packages/metadata-service
RUN pnpm install --frozen-lockfile --filter @music-p2p/metadata-service --filter @music-p2p/shared
RUN pnpm --filter @music-p2p/shared build && pnpm --filter @music-p2p/metadata-service build
RUN pnpm --filter @music-p2p/metadata-service deploy --legacy --prod /out

FROM node:22-alpine
RUN apk add --no-cache postgresql-client bzip2 tar curl
WORKDIR /app
COPY --from=build /out/ /app/
COPY packages/metadata-service/db-sql/ /app/db-sql/
COPY packages/metadata-service/entrypoint.sh /entrypoint.sh
RUN chmod +x /entrypoint.sh
EXPOSE 5555
ENTRYPOINT ["/entrypoint.sh"]
