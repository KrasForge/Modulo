# The runs of Blueprints

Praxis runs the workflows now (issue 64). This is the way out of the old runner, in this order:

1. `modulo migrate-blueprints --analyze`, then install the reviewed workflows and triggers in Praxis.
2. Set `MODULO_LEGACY_BLUEPRINTS=false`. Blueprints and their runs stay readable; nothing runs.
3. On some days, or once after two weeks: `modulo legacy-runs parity --migration migration-out/report.json --database URL`.
   It records every finished day since the freeze. Look at the days that are `different`; repair the workflow, or
   `modulo legacy-runs accept --blueprint ID --reason "..."`.
4. `modulo legacy-runs export --out DIR --database URL`. Keep that directory with the backups: it holds private data.
   `modulo legacy-runs show --from DIR [--run ID]` reads it without a database.
5. Only then the change that deletes: `removal.sql` as the next Flyway migration, and the code in `LEGACY` of
   `NoLegacyExecutionTest`, `frontend/src/features/blueprint`, and what `LegacyBlueprints` switches.

The tool needs `psycopg` and `pyarrow`; `scripts/modulo` gets them with `uv`.
