#!/bin/sh
set -e

DATABASE_URL="${DATABASE_URL:?DATABASE_URL is required}"
MB_DATA_DIR="${MB_DATA_DIR:-/data}"
DUMPS_DIR="$MB_DATA_DIR/dumps"
COVER_DIR="$MB_DATA_DIR/cover-art"
DB_SQL_DIR="/app/db-sql"

echo "[entrypoint] waiting for postgres..."
until pg_isready -d "$DATABASE_URL" -q; do sleep 2; done

TABLE_COUNT=$(psql "$DATABASE_URL" -tAc \
  "SELECT count(*) FROM information_schema.tables WHERE table_schema='musicbrainz'")

if [ "$TABLE_COUNT" -gt 0 ]; then
  echo "[entrypoint] schema already present ($TABLE_COUNT tables) — skipping load"
else
  echo "[entrypoint] creating schema..."
  psql "$DATABASE_URL" -v ON_ERROR_STOP=1 <<'SQL'
CREATE SCHEMA IF NOT EXISTS musicbrainz;
CREATE SCHEMA IF NOT EXISTS cover_art_archive;
CREATE EXTENSION IF NOT EXISTS pg_trgm;
SQL
  export PGOPTIONS='-c search_path=musicbrainz,public'

  # NOTE: CreateSearchIndexes.sql is intentionally omitted. It builds FTS
  # (to_tsvector) indexes via musicbrainz.mb_simple_tsvector(), whose
  # musicbrainz.mb_simple TEXT SEARCH CONFIGURATION is created only by
  # MB's InitDb.pl and is NOT in the vendored scripts. Running it would
  # fail with a missing-config error, and its FTS indexes are useless for
  # our ILIKE search. Search indexes are instead built as pg_trgm GIN
  # indexes after the dump load (see below).
  for f in \
    CreateCollations.sql CreateTypes.sql CreateTables.sql CreateFunctions.sql \
    CreateConstraints.sql CreatePrimaryKeys.sql CreateIndexes.sql \
    InsertDefaultRows.sql; do
    echo "[entrypoint] running $f"
    psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -f "$DB_SQL_DIR/$f"
  done

  echo "[entrypoint] running caa/CreateTables.sql"
  psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -f "$DB_SQL_DIR/caa/CreateTables.sql"
  unset PGOPTIONS

  echo "[entrypoint] resolving fullexport dir..."
  LATEST=$(curl -fsSL https://data.metabrainz.org/pub/musicbrainz/data/fullexport/LATEST)
  echo "[entrypoint] latest export dir: $LATEST"
  mkdir -p "$DUMPS_DIR"
  cd "$DUMPS_DIR"
  base="https://data.metabrainz.org/pub/musicbrainz/data/fullexport/$LATEST"
  for f in mbdump.tar.bz2 mbdump-derived.tar.bz2 mbdump-cover-art-archive.tar.bz2 SHA256SUMS; do
    curl -fL --retry 3 -C - -o "$f" "$base/$f"
  done
  sha256sum -c SHA256SUMS --ignore-missing

  for f in mbdump.tar.bz2 mbdump-derived.tar.bz2 mbdump-cover-art-archive.tar.bz2; do
    echo "[entrypoint] extracting $f"
    tar -xjf "$f"
  done

  # Generate one \copy per table file whose target table exists in the DB.
  # File basenames may be `artist` or `cover_art_archive.cover_art`; derived/caa
  # dumps extract into sibling dirs. Skip SCHEMA/REPLICATION/TIMESTAMP/checksum files.
  psql "$DATABASE_URL" -tAc \
    "SELECT table_schema || '.' || table_name FROM information_schema.tables" > /tmp/existing_tables.txt

  : > /tmp/copy.sql
  for file in $(find mbdump* -type f \
      | grep -vE '/(SCHEMA_SEQUENCE|REPLICATION_SEQUENCE|TIMESTAMP|SHA256SUMS|MD5SUMS)$'); do
    rel=${file#*/}
    table=${rel%.dat}
    case "$table" in
      *.*) target="$table" ;;
      *)   target="musicbrainz.$table" ;;
    esac
    if grep -qx "$target" /tmp/existing_tables.txt; then
      echo "\\copy $target FROM '$file'" >> /tmp/copy.sql
    else
      echo "[entrypoint] skipping unknown table file: $rel"
    fi
  done

  echo "[entrypoint] loading dump (this takes several minutes)..."
  psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -f /tmp/copy.sql

  echo "[entrypoint] building search indexes (pg_trgm GIN)..."
  psql "$DATABASE_URL" -v ON_ERROR_STOP=1 <<'SQL'
CREATE INDEX IF NOT EXISTS artist_name_trgm ON musicbrainz.artist USING gin (name gin_trgm_ops);
CREATE INDEX IF NOT EXISTS release_group_name_trgm ON musicbrainz.release_group USING gin (name gin_trgm_ops);
CREATE INDEX IF NOT EXISTS recording_name_trgm ON musicbrainz.recording USING gin (name gin_trgm_ops);
SQL

  echo "[entrypoint] seeding replication_control..."
  SCHEMA_SEQ=$(cat mbdump/SCHEMA_SEQUENCE 2>/dev/null || cat mbdump-derived/SCHEMA_SEQUENCE)
  REPL_SEQ=$(cat mbdump/REPLICATION_SEQUENCE 2>/dev/null || cat mbdump-derived/REPLICATION_SEQUENCE)
  TS=$(cat mbdump/TIMESTAMP 2>/dev/null || cat mbdump-derived/TIMESTAMP)
  psql "$DATABASE_URL" -v ON_ERROR_STOP=1 <<SQL
INSERT INTO musicbrainz.replication_control
  (id, current_schema_sequence, current_replication_sequence, last_replication_date)
VALUES (1, $SCHEMA_SEQ, $REPL_SEQ, '$TS')
ON CONFLICT (id) DO UPDATE SET
  current_schema_sequence = EXCLUDED.current_schema_sequence,
  current_replication_sequence = EXCLUDED.current_replication_sequence,
  last_replication_date = EXCLUDED.last_replication_date;
SQL
  echo "[entrypoint] schema sequence: $SCHEMA_SEQ, replication sequence: $REPL_SEQ"

  cd /
  rm -rf "$DUMPS_DIR"
fi

mkdir -p "$COVER_DIR"
echo "[entrypoint] starting app"
exec node dist/app.js