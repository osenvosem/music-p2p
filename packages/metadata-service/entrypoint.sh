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
CREATE EXTENSION IF NOT EXISTS cube;
CREATE EXTENSION IF NOT EXISTS earthdistance;
CREATE EXTENSION IF NOT EXISTS unaccent;
-- musicbrainz_unaccent() is a MusicBrainz wrapper over the unaccent extension
-- that is NOT vendored (it lives in MB's InitDb.pl). CreateIndexes.sql builds 8
-- unaccent lower indexes with it, so define the wrapper here for parity.
CREATE OR REPLACE FUNCTION musicbrainz.musicbrainz_unaccent(input text)
  RETURNS text AS $$
    SELECT unaccent(input);
  $$ LANGUAGE SQL IMMUTABLE PARALLEL SAFE STRICT;
-- mb_simple is a MusicBrainz FTS config normally created by InitDb.pl, but it
-- is required by mb_simple_tsvector() in CreateFunctions.sql. We only need it
-- to resolve the function definition (searches use pg_trgm ILIKE, not FTS).
CREATE TEXT SEARCH CONFIGURATION musicbrainz.mb_simple
  (PARSER = default);
ALTER TEXT SEARCH CONFIGURATION musicbrainz.mb_simple
  ADD MAPPING FOR asciiword, word, numword WITH simple;
SQL
  export PGOPTIONS='-c search_path=musicbrainz,public'

  # Schema creation only — no constraints, indexes, or default rows.
  # CreatePrimaryKeys / CreateConstraints / CreateIndexes run AFTER the
  # dump load so that COPY is not slowed by per-row index maintenance and
  # FK validation (the track table alone is ~54M rows).
  #
  # MusicBrainz mirrors do NOT run CreateConstraints.sql (MB's InitDb.pl skips
  # it for RT_MIRROR) — mirrors keep only non-unique indexes, because boundary
  # replication packets (right after a fulldump) legitimately re-point rows to
  # positions already occupied, which the deferrable unique constraints
  # (medium_uniq, track_uniq_medium_position, release_label_uniq) would reject.
  # CreateMirrorIndexes.sql provides the non-unique equivalents.
  #
  # CreateSearchIndexes.sql is intentionally omitted. It builds FTS
  # (to_tsvector) indexes via musicbrainz.mb_simple_tsvector(), whose
  # musicbrainz.mb_simple TEXT SEARCH CONFIGURATION is created only by
  # MB's InitDb.pl and is NOT in the vendored scripts. Running it would
  # fail with a missing-config error, and its FTS indexes are useless for
  # our ILIKE search. Search indexes are instead built as pg_trgm GIN
  # indexes after the dump load (see below).
  #
  # InsertDefaultRows.sql is also intentionally omitted. It seeds
  # "special purpose" rows (artist id 1/2, label id 1,
  # release_group_primary_type 1/2, release_status 1) that the fullexport
  # dump already contains, so pre-seeding them makes the dump's COPY
  # collide on their primary keys. Only the editor rows (id 1/2/4) come
  # from InsertDefaultRows and are absent from the dump, but nothing we
  # load references editor, so they can be skipped.
  for f in \
    CreateCollations.sql CreateTypes.sql CreateTables.sql CreateFunctions.sql; do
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
    if [ -s "$f" ]; then
      echo "[entrypoint] $f already present, skipping download"
      continue
    fi
    curl -fL --retry 3 -C - -o "$f" "$base/$f"
  done
  # BusyBox sha256sum has no --ignore-missing, so filter the checksum file down
  # to the files we actually downloaded before checking. Lines are "<hash> *<file>".
  : > SHA256SUMS.filtered
  for f in mbdump.tar.bz2 mbdump-derived.tar.bz2 mbdump-cover-art-archive.tar.bz2; do
    grep " \*${f}$" SHA256SUMS >> SHA256SUMS.filtered
  done
  sha256sum -c SHA256SUMS.filtered

  # Extract only if the target directory doesn't already exist — the 27GB
  # mbdump tarball re-extraction is wasteful on re-runs.
  if [ ! -d mbdump ]; then
    echo "[entrypoint] extracting mbdump.tar.bz2"
    tar -xjf mbdump.tar.bz2
  else
    echo "[entrypoint] mbdump/ already extracted, skipping"
  fi
  if [ ! -d mbdump-derived ]; then
    echo "[entrypoint] extracting mbdump-derived.tar.bz2"
    tar -xjf mbdump-derived.tar.bz2
  else
    echo "[entrypoint] mbdump-derived/ already extracted, skipping"
  fi
  if [ ! -d mbdump-cover-art-archive ]; then
    echo "[entrypoint] extracting mbdump-cover-art-archive.tar.bz2"
    tar -xjf mbdump-cover-art-archive.tar.bz2
  else
    echo "[entrypoint] mbdump-cover-art-archive/ already extracted, skipping"
  fi

  # Fix incomplete last lines in dump files — fullexport dumps sometimes
  # truncate the final row (e.g., recording table). Check each file: if the
  # last line has fewer tab-separated fields than the first, remove it.
  for file in $(find mbdump* -type f \
      | grep -vE '/(SCHEMA_SEQUENCE|REPLICATION_SEQUENCE|TIMESTAMP|SHA256SUMS|MD5SUMS)$'); do
    first_cols=$(head -1 "$file" | awk -F'\t' '{print NF}')
    last_cols=$(tail -1 "$file" | awk -F'\t' '{print NF}')
    if [ "$last_cols" -lt "$first_cols" ]; then
      echo "[entrypoint] removing incomplete last line from ${file#*/}"
      head -n -1 "$file" > "${file}.tmp" && mv "${file}.tmp" "$file"
    fi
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
    # replication_control is seeded after load with ON CONFLICT, using the
    # dump's SCHEMA_SEQUENCE / REPLICATION_SEQUENCE values.
    if [ "$target" = "musicbrainz.replication_control" ]; then
      echo "[entrypoint] skipping replication_control (seeded separately)"
      continue
    fi
    if grep -qx "$target" /tmp/existing_tables.txt; then
      echo "\\copy $target FROM '$file'" >> /tmp/copy.sql
    else
      echo "[entrypoint] skipping unknown table file: $rel"
    fi
  done

  echo "[entrypoint] loading dump (no indexes/FKs yet — this is fast)..."
  psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -f /tmp/copy.sql

  echo "[entrypoint] backfilling release_first_release_date / recording_first_release_date..."
  # These tables are maintained by triggers (set_release_first_release_date /
  # set_recordings_first_release_dates) on release/medium/track INSERT/UPDATE.
  # The fullexport dump does not carry them as .dat files, and COPY does not
  # fire row triggers, so derive them here from the same source tables the
  # trigger functions use (release_country + release_unknown_country).
  psql "$DATABASE_URL" -v ON_ERROR_STOP=1 <<'SQL'
INSERT INTO musicbrainz.release_first_release_date
  SELECT DISTINCT ON (release) release,
      date_year AS year,
      date_month AS month,
      date_day AS day
  FROM (
      SELECT release, date_year, date_month, date_day FROM musicbrainz.release_country
      WHERE (date_year IS NOT NULL OR date_month IS NOT NULL OR date_day IS NOT NULL)
      UNION ALL
      SELECT release, date_year, date_month, date_day FROM musicbrainz.release_unknown_country
  ) all_dates
  WHERE NOT EXISTS (
      SELECT TRUE FROM musicbrainz.release
       WHERE musicbrainz.release.id = all_dates.release AND status = 6
  )
  ORDER BY release, year NULLS LAST, month NULLS LAST, day NULLS LAST;

INSERT INTO musicbrainz.recording_first_release_date
  SELECT DISTINCT ON (track.recording)
      track.recording, rd.year, rd.month, rd.day
  FROM musicbrainz.track
  JOIN musicbrainz.medium ON medium.id = track.medium
  JOIN musicbrainz.release_first_release_date rd ON rd.release = medium.release
  ORDER BY track.recording,
      rd.year NULLS LAST,
      rd.month NULLS LAST,
      rd.day NULLS LAST;
SQL

  echo "[entrypoint] creating primary keys, constraints, and indexes..."
  export PGOPTIONS='-c search_path=musicbrainz,public'
  for f in CreatePrimaryKeys.sql CreateIndexes.sql CreateMirrorIndexes.sql; do
    echo "[entrypoint] running $f"
    psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -f "$DB_SQL_DIR/$f"
  done
  unset PGOPTIONS

  # The vendored caa/ only ships CreateTables.sql (no PKs/indexes), and the
  # fullexport's cover-art-archive dump is loaded via \copy which doesn't fire
  # triggers or create constraints. Without these the cover_art / cover_art_type
  # joins in has_cover (and resolveReleaseGroupCover) seq-scan millions of rows,
  # making search take ~10s. Mirror MB's caa CreatePrimaryKeys.sql + CreateIndexes.sql.
  echo "[entrypoint] creating cover_art_archive primary keys and indexes..."
  psql "$DATABASE_URL" -v ON_ERROR_STOP=1 <<'SQL'
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'art_type_pkey') THEN
    ALTER TABLE cover_art_archive.art_type ADD CONSTRAINT art_type_pkey PRIMARY KEY (id);
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'cover_art_pkey') THEN
    ALTER TABLE cover_art_archive.cover_art ADD CONSTRAINT cover_art_pkey PRIMARY KEY (id);
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'cover_art_type_pkey') THEN
    ALTER TABLE cover_art_archive.cover_art_type ADD CONSTRAINT cover_art_type_pkey PRIMARY KEY (id, type_id);
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'image_type_pkey') THEN
    ALTER TABLE cover_art_archive.image_type ADD CONSTRAINT image_type_pkey PRIMARY KEY (mime_type);
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'release_group_cover_art_pkey') THEN
    ALTER TABLE cover_art_archive.release_group_cover_art ADD CONSTRAINT release_group_cover_art_pkey PRIMARY KEY (release_group);
  END IF;
END $$;
CREATE UNIQUE INDEX IF NOT EXISTS art_type_idx_gid ON cover_art_archive.art_type (gid);
CREATE INDEX IF NOT EXISTS cover_art_idx_release ON cover_art_archive.cover_art (release);
CREATE INDEX IF NOT EXISTS cover_art_type_idx_type ON cover_art_archive.cover_art_type (type_id);
SQL

  # Drop the B-tree name index on release_group: our searches are ILIKE '%...%'
  # (trgm), and this B-tree lets the planner choose a full index scan + nested
  # loop over the trgm bitmap scan once JOINs are present, making album search
  # take ~5-16s for non-matching queries. Exact-name lookups are not used.
  echo "[entrypoint] dropping release_group B-tree name index (trgm covers ILIKE)"
  psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -c \
    "DROP INDEX IF EXISTS musicbrainz.release_group_idx_name"

  echo "[entrypoint] building search indexes (pg_trgm GIN)..."
  psql "$DATABASE_URL" -v ON_ERROR_STOP=1 <<'SQL'
CREATE INDEX IF NOT EXISTS artist_name_trgm ON musicbrainz.artist USING gin (name gin_trgm_ops);
CREATE INDEX IF NOT EXISTS release_group_name_trgm ON musicbrainz.release_group USING gin (name gin_trgm_ops);
CREATE INDEX IF NOT EXISTS recording_name_trgm ON musicbrainz.recording USING gin (name gin_trgm_ops);
SQL

  echo "[entrypoint] seeding replication_control..."
  SCHEMA_SEQ=$(cat SCHEMA_SEQUENCE)
  REPL_SEQ=$(cat REPLICATION_SEQUENCE)
  TS=$(cat TIMESTAMP)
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

  cd /app
  rm -rf "$DUMPS_DIR"
fi

mkdir -p "$COVER_DIR"
echo "[entrypoint] starting app"
exec node dist/app.js
