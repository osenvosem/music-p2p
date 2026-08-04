# db-sql

Vendored Official MusicBrainz schema SQL scripts, pinned to a single
musicbrainz-server commit SHA.

## Source

All files are fetched from the Official MusicBrainz server repository:

```
https://raw.githubusercontent.com/metabrainz/musicbrainz-server/<SHA>/admin/sql
```

`<SHA>` is the pinned commit recorded in `VERSION` and is the value of the
`SCHEMA_SEQUENCE` (schema version) the scripts were captured at. Because
every file is fetched at the same `<SHA>`, the whole schema is consistent and
matches the replication packet stream the dumps are generated from.

The pinned commit SHA is `424c5fad44da2b3ad55d08286fe8ad07c11ec471`.

## Contents

```
db-sql/
  CreateCollations.sql    custom collations
  CreateTypes.sql         custom types / domains
  CreateTables.sql        core tables (incl. replication_control)
  CreateFunctions.sql     functions & triggers
  CreateConstraints.sql   foreign keys & checks
  CreatePrimaryKeys.sql   primary keys
  CreateIndexes.sql       regular indexes
  CreateSearchIndexes.sql trigram GIN search indexes (pg_trgm)
  InsertDefaultRows.sql   default / seed rows (incl. replication_control)
  caa/CreateTables.sql    Cover Art Archive tables
  VERSION                 pinned commit SHA + fetch date
  README.md               this file
```

`dbmirror2.sql` (the source server's change-capture staging schema) is
intentionally **not** vendored. A mirror applies replication packet files
directly and never writes to `dbmirror2.*`, so the tables and change-capture
triggers must not exist on the mirror. `replication_control` is a core table
created by `CreateTables.sql`.

## Schema sequence

`replication_control.current_schema_sequence` is seeded by
`InsertDefaultRows.sql` and must match the pinned schema version. When a dump
is loaded (see the entrypoint in Task 3), the loader sets the actual current
sequence from the dump's `SCHEMA_SEQUENCE` marker and verifies it against the
pinned scripts.

## Upgrade procedure

To bump the pinned schema:

1. Record the new SHA: `git ls-remote https://github.com/metabrainz/musicbrainz-server HEAD`
2. Re-download all scripts at the new SHA (same loop as the initial fetch).
3. Update `VERSION`.
4. Load a **fresh** MusicBrainz dump and re-import the scripts — the schema
   and the replication sequence advance together, so you cannot keep an old
   database. Re-applying only the SQL scripts against an existing DB is
   unsupported.
