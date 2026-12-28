# Database setup and recovery

The schema baseline through release **`2026-12-release`** comprises **29 public application tables** (all with RLS and primary keys), **4 current-term views**, and **backend-only service-role access** (no direct `anon`/`authenticated` table or RPC grants). Existing production projects already have all migrations through `20261227020000_course_min_enrollment.sql` applied; do **not** modify already-applied migration files or replay `bootstrap.psql` against an existing database. Only run the new forward-only migration `migrations/20261228000000_release_readiness_2026_12.sql` once in the SQL Editor as `postgres` to update `production_readiness()` and re-assert least-privilege execute grants on `run_current_term_operation`.

The ordered list of bootstrap SQL files lives in [`baseline/manifest.json`](baseline/manifest.json) and matches [`baseline/bootstrap.psql`](baseline/bootstrap.psql) line-for-line (enforced by `node scripts/check-sql-manifest.cjs` in CI). The historical migration directory contains incremental upgrades to existing databases; **do not replay that full history onto an empty database.** `baseline/schema.sql` is the historical snapshot through migration `20261020135038` (with no student, faculty, password, campus, registration, or attendance rows), followed by the ordered post-snapshot migrations in `manifest.json`. `20261220020000_remove_redundant_register_number.sql` is explicitly excluded as a historical one-time cleanup (documented in `manifest.json`).

For a **fresh Supabase project**, use its standard Auth installation and run as the database `postgres` user:

```sh
psql "$NEW_DATABASE_URL" -f supabase/baseline/bootstrap.psql
```

The bootstrap loads the snapshot, seeds the 30 public timetable periods, then applies the later teacher-change repair both stages of the plain-English prerequisite schema, and the application schema cleanup. It stops at the first SQL error. It is intentionally not idempotent: running a schema bootstrap over an existing application database fails rather than replacing it. Do not run it against the current live project.

After bootstrap, align the Supabase CLI migration history with the historical versions already represented by the snapshot and the later migrations applied by bootstrap, using `supabase migration repair --help` for the installed CLI. This records history only; never replay the historical SQL. Apply only subsequent migrations to this initialized database.

**Convention for all future migrations:** include transaction-local `lock_timeout`/`statement_timeout`, `DO $$` precondition checks for required columns/routines/constraints, explicit `REVOKE ALL ... FROM PUBLIC, anon, authenticated` and `GRANT EXECUTE ... TO service_role` on every created/replaced function, and register the new file in both `baseline/manifest.json` and `baseline/bootstrap.psql` (CI fails via `scripts/check-sql-manifest.cjs` otherwise). Never edit a migration that has already been applied to production; ship forward-only migrations instead.

Create the initial administrator through Supabase Auth, then insert the matching UUID/name/email into `public.admins` using trusted administrator access. Create campuses, departments and faculty through the portal. Set backend credentials and public client configuration to the new project. Application clients have no direct table/RPC grants; only the backend service role accesses application data.

For disaster recovery with existing users and records, use Supabase project backups/PITR or a separately secured full logical backup covering Auth, Storage and application data. This schema snapshot is for provisioning and schema reconstruction; it is not a backup of user records, authentication configuration, service secrets, storage files or platform-managed schemas. Preserve those independently according to the institution's retention policy.

Verification:

```sh
npm test
```

The regression suite restores the full schema into an isolated PostgreSQL runtime, applies newer migrations, verifies backend-only access/readiness and exercises transactional teacher changes, rollback, role validation and clash prevention. Synthetic accounts exist only in the test database. Production data is not used.

See [the prerequisite release procedure](PREREQUISITES_ROLLOUT.md) before deploying the new course prerequisite model to an existing database.

See [the schema cleanup release procedure](SCHEMA_CLEANUP_ROLLOUT.md) for the completed production schema removal, application publication steps and recovery procedure.
