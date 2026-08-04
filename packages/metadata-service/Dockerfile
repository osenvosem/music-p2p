FROM node:22-alpine

RUN apk add --no-cache postgresql-client bzip2 tar curl

WORKDIR /app
# Build outside docker via pnpm; copy compiled output only.
# Compose build context is the repo root (see task brief / Task 4).
COPY packages/metadata-service/package.json ./
COPY packages/metadata-service/dist/ dist/
COPY packages/metadata-service/db-sql/ db-sql/
COPY packages/metadata-service/entrypoint.sh /entrypoint.sh
RUN chmod +x /entrypoint.sh

EXPOSE 5555
ENTRYPOINT ["/entrypoint.sh"]