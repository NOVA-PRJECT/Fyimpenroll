# AGENTS.md — FYIMP Course Registration Portal

Single authoritative reference for coding agents and engineers working in this repository. All timeless conventions, architecture boundaries, operational invariants, and non-obvious contracts live here.

## 1. Workspace & Stack Map

- **Monorepo (`npm` workspaces):** `["frontend", "backend", "mobile", "contracts"]` — requires Node `>=24.24.0 <25` (`.nvmrc`) and `npm@11.17.0`.
- **`backend/` (`courseregis-backend`):** NestJS 11 API + embedded review queue worker (`dist/main`, `dist/worker`), ExcelJS exports, and Python OR-Tools solver (`requirements.txt`: `ortools==9.15.6755`, `protobuf==6.33.6`). Hosted on Render Free (`render.yaml`).
- **`frontend/` (`courseregis-frontend`):** Next.js 16.4.6 App Router web portal + PWA (`frontend/src/proxy.ts` proxy, `frontend/public/sw.js`). Hosted on Vercel at `https://fyimpenroll.vercel.app`. Auto-managed `frontend/AGENTS.md` is rewritten by `next dev` — leave it untouched.
- **`mobile/` (`mobile`):** Expo Router app on Expo SDK 58 (`~58.1.5`), React Native `0.88.2`, React `19.3.0`, TypeScript `~6.0.3`. Uses Expo's automatic monorepo Metro config.
- **`contracts/` (`@fyimp/contracts`):** Shared enums, parsers, validation schemas, and policy constants imported across workspaces.

## 2. Coding & Repository Conventions

Apply to new and touched files (avoid unrelated bulk renames):

1. **File naming:** `kebab-case` for new source, helper, and script files (e.g. `auth-guard.helpers.ts`, `validator-rules.ts`, `env.schema.ts`). React components may use `PascalCase.tsx` matching the exported component.
2. **Import ordering:** (a) framework/external packages, (b) `@fyimp/contracts` / `@/` aliases, (c) relative `./` / `../` imports. Prefer `import type` for type-only imports to prevent reverse runtime cycles.
3. **Database boundary:** Keep PostgreSQL `snake_case` mapping at the service/adapter boundary. Never expose raw provider `error.message` or internal IDs in HTTP exceptions; log redacted diagnostics via `formatSafeError`.
4. **Shared contracts & constants:** Place cross-layer enums, parsers (`parseSemesterParity`), and policy constants (`RPC_BATCH_SIZE`, `DEFAULT_COURSE_SEAT_LIMIT`, `MIN_COURSE_ENROLLMENT`) in `contracts/`.
5. **SQL migrations:** Never edit already-applied production migrations. Ship forward-only migrations with transaction-local `lock_timeout`/`statement_timeout`, `DO $$` precondition checks, explicit `REVOKE ALL ... FROM PUBLIC, anon, authenticated` and `GRANT EXECUTE ... TO service_role` on every created/replaced function, and register each new file in both `supabase/baseline/manifest.json` and `supabase/baseline/bootstrap.psql` (`node scripts/check-sql-manifest.cjs` enforces exact parity).
6. **Quality gates:** Run `npm run lint`, `node scripts/check-sql-manifest.cjs`, `npm run build:backend`, frontend typecheck, and relevant `node --test` suites before committing.

## 3. Database & Recovery Rules

- **Schema model (`2026-12-release`):** 29 public application tables (all with RLS and primary keys), 4 current-term views, backend-only `service_role` access (no direct `anon`/`authenticated` table or RPC grants).
- **Existing production DB:** Never replay `supabase/baseline/bootstrap.psql` or historical migrations on a live database, and never edit migrations already applied in production (through `20261227020000_course_min_enrollment.sql`).
- **Fresh Supabase project only:** Run as `postgres` on a new project with standard Auth installed:
  ```sh
  psql "$NEW_DATABASE_URL" -f supabase/baseline/bootstrap.psql
  ```
  `supabase/baseline/schema.sql` snapshots through `20261020135038`; `manifest.json` lists the ordered post-snapshot files (`20261220020000_remove_redundant_register_number.sql` is intentionally excluded as a historical one-time cleanup). After bootstrap, align CLI history via `supabase migration repair` (record history only; never replay SQL). Create the first admin in Supabase Auth and insert the matching UUID/name/email into `public.admins`.
- **Pending forward-only prod SQL checklist (run as `postgres` in SQL Editor):**
  1. Run `supabase/migrations/20261228000000_release_readiness_2026_12.sql` and confirm `SELECT public.production_readiness();` returns `"ready": true`, `"release": "2026-12-release"`, `"decemberReleaseVersion": 1`.
  2. Run a read-only violation count check for `campus_settings.review_credit_range`, `faculty.review_teacher_department`, and `period_attendance_sessions.review_attendance_totals` — confirm all 3 counts are `0`.
  3. Only when all 3 counts are `0`, run `supabase/migrations/20261228010000_validate_review_check_constraints.sql`.
- **Data backups:** `supabase/baseline/` reconstructs schema only — not Auth users, storage files, secrets, or application rows. Use Supabase backups/PITR or full logical backups for disaster recovery.
- **Auth email template:** `supabase/templates/recovery.html` points to `/api/auth/recovery/confirm?token_hash={{ .TokenHash }}&type=recovery` (asserted by `tests/password-recovery.test.cjs`).
- **Indexes & locks:** Keep `idx_timetable_entries_teacher_slot` — do not add a redundant non-partial `(teacher_id)` index unless live `EXPLAIN (ANALYZE, BUFFERS)` proves `teacher_id IS NULL` scans hurt performance. Lifecycle, roster, and assignment writers retain the exclusive global advisory lock `76102622134917`.

## 4. Commands, Environment & CI

```sh
npm ci                                  # Clean install from lockfile
npm run dev                             # Backend + frontend together
npm run lint                            # node scripts/check-static-quality.cjs
npm run build                           # Backend + frontend production builds
npm test                                # build:backend + test:regression
npm run test:browser                    # Playwright fixture tests
npm run test:postgres                   # Isolated Postgres concurrency suite
node scripts/check-sql-manifest.cjs     # Manifest ↔ bootstrap.psql parity
npm run start:worker --workspace=backend # Dedicated queue worker (when split)
npm run start:go --workspace=mobile     # Expo Go dev server (--clear)
npm run typecheck --workspace=mobile    # Mobile TypeScript check
npm run doctor --workspace=mobile       # Expo dependency health check
npm run build --workspace=mobile        # Android/iOS Hermes export (not APK/IPA)
```

### Required environment invariants

- **Production origins:** Web `BACKEND_URL`, `NEXT_PUBLIC_SUPABASE_URL`, backend `FRONTEND_URL`, and `SUPABASE_URL` must all be valid `https://` origins. Keep `FYIMP_LOOPBACK_TEST` unset in deployed environments (CI-only loopback mock build). Never cache dynamic HTML independently of its CSP nonce header.
- **Rate limiting:** `UPSTASH_REDIS_REST_URL` and `UPSTASH_REDIS_REST_TOKEN` must be either both set (shared instance across replicas) or both unset (per-replica bounded fallback).
- **Render worker & solver:** `RUN_REVIEW_WORKER=true` runs queue processing inside the API web process; do not flip to `false` until a dedicated worker service (`npm run start:worker --workspace=backend`) passes `public.review_worker_health()`. Keep `OPENBLAS_NUM_THREADS=1` and `OMP_NUM_THREADS=1`. Monitor `https://<api>/api/health/ready` (checks `database`, `solverAndRules`, `worker`), not `/api/health` (liveness only).
- **Password screening:** Outbound HTTPS to `api.pwnedpasswords.com` is required for new/changed passwords (fails closed on outage; existing-password login does not depend on it).
- **Mobile `.env`:** `mobile/scripts/check-config.cjs` validates all four `EXPO_PUBLIC_*` vars (`API_BASE_URL`, `SUPABASE_URL`, `SUPABASE_ANON_KEY`, `PORTAL_URL=https://fyimpenroll.vercel.app`). `mobile/src/config/service-url.cjs` allows plain `http://` **only** for `localhost`, `127.0.0.1`, `[::1]`, or `10.0.2.2` when `EXPO_PUBLIC_ALLOW_LOCAL_HTTP=true` in `__DEV__`; physical phones need HTTPS (deployed backend or HTTPS tunnel).
- **Internal assessment AI:** Off by default unless `ASSESSMENT_AI_APPROVED` is exactly `true` on the API. Configure either `GEMINI_API_KEY` (default model `gemini-3.1-flash-lite`, override via `GEMINI_ASSESSMENT_MODEL`) or `ASSESSMENT_AI_URL` (+ `ASSESSMENT_AI_MODEL`, `ASSESSMENT_AI_KEY`). Never expose keys client-side.
- **CI workflows:** `.github/workflows/production-checks.yml` and `.github/workflows/security.yml` run with SHA-pinned Actions and digest-pinned `gitleaks` (`npm audit`, `pip-audit --strict`, CodeQL, Postgres concurrency, Playwright, SQL package checks, Python solver smoke, mobile typecheck/build).

## 5. Security, Clients & Dependency Pins

- **Auth & recovery:** Web has no browser Supabase client; all auth/recovery flows run through the backend with `HttpOnly`, `SameSite=Lax`, `Path=/` cookies. `GET /api/auth/recovery/confirm` must never consume `token_hash` (scanner-safe redirect to `/reset-password/confirm`; confirmation happens on explicit `POST`). Policy consent version is `2026-12-21`.
- **Audit & privacy:** Audit logs record internal actor/target IDs, event type, role, timestamp, result, and counts/flags — omitting contact details, IP addresses, register numbers, user agents, and free-form updates. **GPS coordinates are never persisted.**
- **Excel/CSV limits:** Max `20,000` source rows, `450,000` cells (including headers), and `24 MiB` uncompressed field values. Large `.xlsx` exports use a background worker thread.
- **Mobile role scope & UX:** Keep native mobile UI/UX (bottom tabs, grouped lists, slide-up sheets, pill steppers) distinct from the web mobile layout. `teaching_staff` and `superadmin` are gated to `"Use Web Portal"`. HOD mobile includes only selected features (`1, 2, 3, 5, 9, 10, 11, 16`); Campus Director mobile includes only (`D1, D2, D7`). Offline attendance queue persists per account — verify logout/account-switch isolation on real devices.
- **Web PWA (`frontend/public/sw.js`):** Registers only in production on secure origins; caches only allowlisted public offline fallback assets (`offline.html`, icons, CSS/JS) — never API, account, RSC, or auth responses. Bump `CACHE_NAME` when fallback assets change. Install reminder keys `fyimp:pwa-install-reminder:last-shown:v1` (72h cooldown) and `fyimp:pwa-install-reminder:handled:v1` persist across sign-in/logout. Public PWA assets remain accessible with a `session_ended` cookie.
- **Dependency overrides (root `package.json`):** Keep `react@19.3.0`, `react-native@0.88.2`, `react-native-reanimated@4.7.1`, `react-native-worklets@0.13.3`, `node-forge@1.4.5`, and `zod@4.6.7` aligned (Expo SDK 58 removed `braces`/`query-string`/`decode-uri-component`). Keep ExcelJS on its supported Archiver range (`Archiver 7` breaks `StreamBuf.pipe()` with ExcelJS 4.4.0); keep `exceljs` `uuid`/`unzipper` overrides. Run `npx expo install --check` after mobile module changes.
- **Incident response (5 steps):** (1) Contain first (rotate exposed keys/disable exploited endpoint), (2) Assess scope (remember GPS is never stored), (3) Document timeline/root cause/data, (4) Notify HOD/IT Centre (`itcentre@kannuruniversity.ac.in`) then affected users, (5) Patch, re-test, and confirm closure.

## 6. Non-Obvious Feature Contracts & Known Follow-Ups

- **Internal assessments:** Mark books are shared per course, campus, year, semester, and term version with optimistic revisions (stale saves must reload). AI receives only instructions, component names, and temporary labels — never student rows, aliases, marks, or IDs; server validates plans and computes totals (percentage comparison, earlier component breaks ties, scaled to `50` and rounded up). Prompt drafts live in tab-scoped session storage only.
- **Registration & promotion:** Current ranked choices live in `registration_preferences.preferences`; confirmed enrollments occupy registration course slots. Promoting a campus flips `campus_semester_parity` once. Courses expose `enforce_min_enrollment`.
- **Backend endpoint nuances:**
  - `GET /api/faculty/defaulters` returns **registration submission status**, not `<75%` attendance defaulters.
  - `/api/attendance/export/statement` is `@Roles('hod', 'superadmin')` only.
  - `/api/hod/export-students-excel` returns JSON rows (CSV-exported on mobile); `/api/export/registrations?format=xlsx` returns binary `.xlsx`.
  - `/api/timetable/entries` returns camelCase fields (`day`, `period`, `courseCode`, `courseName`, `departmentId`, `isLabBlock`, `status`).
- **Known deferred non-blockers:** `executeElectiveRound` duplicate-slot skip in `backend/src/modules/allocation/round-evaluator.ts`; raw `${assignError.message}` interpolation in `period-attendance.service.ts:400`; optional `decemberReleaseVersion === 1` check in `HealthController.checkDatabase()` after `20261228000000` is applied in production.
