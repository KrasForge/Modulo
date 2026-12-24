---
type: operations
title: "Database"
description: "Schema rules, access under row-level security, taking over an old database, backup and restore."
tags: ["postgresql", "flyway", "backup", "restore"]
verified:
  - by: openwiki/0.11.0
    at: 2026-12-24T02:14:58.060Z
sources:
  - id: openwiki-source-735f22d563bf24cc851b9ed5
    resource: repo://backend/src/main/java/com/modulo/migration/SchemaMigrationTool.java
  - id: openwiki-source-0eaac3ad13d95d23bf568131
    resource: repo://backend/src/main/resources/db/postgresql/V38__Owner_row_level_security.sql
  - id: openwiki-source-206e4f27a2deb9f6cc147dbf
    resource: repo://database/backups/crontab
generated: { by: "claude-code", at: "2026-12-24T02:14:58.060Z" }
---

# Database

## Migrations

- Files are in `backend/src/main/resources/db/postgresql`. The history is in `modulo_schema_history`.
- Add a file with the next number. Never edit one that was shipped.
- Only add columns and tables while the previous release may still come back.
- A new table with an owner needs a policy.
- `database/migrations` belongs to an older, different schema. Do not give it to Flyway.

`./mvnw -pl backend test -Dtest=SchemaMigrationTest` tests a new installation, an upgrade of a real dump and a changed file.

## Direct access

A login that is not a superuser sees no rows until it says for whom it acts:

```sql
set app.current_owner = '*';
```

For a dump with such a login:

```sh
PGOPTIONS='-c app.current_owner=*' pg_dump --enable-row-security …
```

Never use `--enable-row-security` without that setting. The dump would lack the rows without saying so.

## Taking over an old database

A database from before Flyway must be taken over once. `SchemaMigrationTool` has three commands: `adopt`, `migrate` and `validate`. On the
server, `Oikos/clusters/netcup-compose/schema.sh` calls them.

1. Make a backup, restore it elsewhere and try all three there.
2. Stop the backend.
3. Run `adopt`, `migrate` and `validate`, and start the new release.

If it refuses, compare the schemas on the copy. Do not switch on `baseline-on-migrate` or `ddl-auto=update`.

### Notes without an owner

They stay hidden until an administrator assigns them. Write a list `note_id,owner_id`, check every line, and stop the backend.
`com.modulo.migration.OwnershipBackfillTool` first shows the result with `preview` and then writes it with `apply`. An email address
alone does not prove who owns a note.

## Backup

| Target | Tool |
| --- | --- |
| Server | `backup.sh` in `Oikos/clusters/netcup-compose`, every night, with an encrypted copy elsewhere |
| Raspberry Pi | `backup.sh` in `Oikos/clusters/pi-compose`. You plan it with cron |
| Compose | `docker-compose.backup.yml`, every day at 02:00 UTC |

Between two backups, up to one day of work can be lost. Attachments, the secrets of the server and external stores are not in a database
backup. Save them too. Test a restore before you need one.

## Restore

1. Stop the backend.
2. Restore into a new, empty database and not over the running one:

   ```sh
   PGDATABASE=restored_modulo ./scripts/state-backup.sh restore /secure/backup.dump
   ```

3. Run `validate`, then let the backend use the new database.
4. Go through the [check after a release](runbooks.md#check-after-a-release).

The script also changes the storage generation and revokes grants. A plain `pg_restore` does not. Then devices with waiting edits could
overwrite restored data without a question.
