# Integration test database

`drizzle-kit push` creates tables without most of what `drizzle/*.sql` adds, so a
pushed database accepts values production refuses. After pushing, add the
constraints (only `localhost:54329` is accepted):

    npx tsx scripts/integration/_harness/apply-constraints.ts postgres://postgres@localhost:54329/<db>

Then apply any `drizzle/*.sql` migration that is newer than the snapshot.

`schema-constraints.json` is a definitions-only snapshot of the production
`public` schema: column NOT NULL and defaults, CHECK / UNIQUE / foreign keys,
unique and partial indexes, functions and triggers. `tests/db-check-values.test.ts`
compares app writes with it, so refresh it when a migration changes a constraint
(sources: `information_schema.columns`, `pg_get_constraintdef`, `pg_indexes`,
`pg_get_functiondef`, `pg_get_triggerdef`). One row per line keeps diffs readable.

Scripts that need extra environment: `ai-scheduler` (`AI_DRY_RUN`, a placeholder
`ANTHROPIC_API_KEY`), `dev-lead-nurture` (`WHATSAPP_PROVIDER=dry_run`,
`EMAIL_DRY_RUN=0`, placeholder `RESEND_API_KEY` and `RESEND_FROM_EMAIL`).
