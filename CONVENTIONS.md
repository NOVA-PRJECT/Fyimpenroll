# Coding & Repository Conventions

Apply these standards to **new and touched files** (avoid unrelated bulk renames):

1. **File naming:** Use `kebab-case` for new source, helper, and script files (e.g., `auth-guard.helpers.ts`, `validator-rules.ts`, `env.schema.ts`). React components may keep `PascalCase.tsx` matching the exported component name.
2. **Import ordering:** (a) framework/external packages, (b) `@fyimp/contracts` / `@/` aliases, (c) relative `./` / `../` imports. Prefer `import type` for type-only imports to prevent reverse runtime cycles.
3. **Database boundary:** Keep PostgreSQL `snake_case` field mapping at the service/adapter boundary. Never expose raw provider `error.message` or internal IDs in HTTP exceptions; log redacted diagnostics via `formatSafeError`.
4. **Shared contracts & constants:** Put cross-layer enums, parsers (`parseSemesterParity`), and policy constants (`RPC_BATCH_SIZE`, `DEFAULT_COURSE_SEAT_LIMIT`, `MIN_COURSE_ENROLLMENT`) in `contracts/`.
5. **SQL migrations:** Never edit already-applied production migrations. Add forward-only migrations with `lock_timeout`/`statement_timeout`, `DO $$` precondition checks, explicit `REVOKE ALL / GRANT EXECUTE TO service_role`, and register them in both `supabase/baseline/manifest.json` and `supabase/baseline/bootstrap.psql` (`node scripts/check-sql-manifest.cjs`).
6. **Quality gates:** Run `npm run lint`, `node scripts/check-sql-manifest.cjs`, `npm run build:backend`, frontend typecheck, and relevant `node --test` suites before submitting changes.
