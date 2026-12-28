# Phase 4D Operational Runbook & Final Release Checklist

This runbook covers the live/infrastructure items from Phase 4D (`A4`, `T2`, `DB4`) plus the ordered deployment checklist for Phases 1–4D.

## 1. Pre-Deploy Production Checklist (Phases 1–4C)

1. **Sync lockfile & pin CI references (online step):**
   - Run `npm install` once to sync `package-lock.json` after removing `@supabase/supabase-js` from `frontend/package.json` (`D3`) and `papaparse` / `@types/papaparse` from `backend/package.json` (`D4`).
   - Pin GitHub Actions commit SHAs and the `ghcr.io/gitleaks/gitleaks` digest (`O2`) in `.github/workflows/production-checks.yml` and `.github/workflows/security.yml`.
2. **Verify Render runtime & environment (`S1`, `S3`, `O3`):**
   - Confirm Render supports `NODE_VERSION=24.24.0` (matching `.nvmrc` and `package.json` `engines.node`).
   - Confirm `FRONTEND_URL` contains only valid `https://` origin(s) — backend startup now fails fast in production otherwise.
   - Confirm `SUPABASE_URL` uses `https://` and `SUPABASE_SERVICE_ROLE_KEY`, `SUPABASE_ANON_KEY` are set (and `UPSTASH_REDIS_REST_URL` + `UPSTASH_REDIS_REST_TOKEN` are either both set or both unset).
3. **Run forward-only SQL migrations in production Supabase SQL Editor (as `postgres`):**
   - **Never** modify or replay already-applied migrations (`20261223010000`–`20261227020000`).
   - Step A: Run `supabase/migrations/20261228000000_release_readiness_2026_12.sql`. Verify:
     ```sql
     SELECT public.production_readiness();
     -- Expect: "ready": true, "release": "2026-12-release", "decemberReleaseVersion": 1
     ```
   - Step B (`DB3`): Run this read-only pre-flight query and confirm **all 3 counts are `0`**:
     ```sql
     SELECT 'campus_settings.review_credit_range' AS check_name, count(*) AS violations
       FROM public.campus_settings WHERE NOT (min_credits >= 0 AND max_credits >= min_credits)
     UNION ALL
     SELECT 'faculty.review_teacher_department', count(*)
       FROM public.faculty WHERE NOT (role <> 'teacher' OR department_id IS NOT NULL)
     UNION ALL
     SELECT 'period_attendance_sessions.review_attendance_totals', count(*)
       FROM public.period_attendance_sessions
       WHERE NOT (total_students >= 0 AND present_count >= 0 AND absent_count >= 0 AND present_count + absent_count = total_students);
     ```
   - Step C: Only when all 3 counts are `0`, run `supabase/migrations/20261228010000_validate_review_check_constraints.sql`.
   - Step D *(optional follow-up)*: After `20261228000000` is live, require `data.schema.decemberReleaseVersion === 1` inside `backend/src/modules/health/health.controller.ts`.
4. **Verify CI gates on the release commit:**
   - `production-checks.yml`: `database-concurrency` (`test:postgres` against the updated 32-entry manifest), `browser-regressions`, `sql-packages` (including `check-sql-manifest.cjs`), `npm run lint`, `python tests/solver_smoke.py` (pinned `ortools==9.15.6755`), `npm run build`, `check-web-routing.cjs --browser`, `npm run test:regression`, mobile typecheck + build.
   - `security.yml`: `npm audit --omit=dev`, `npm audit`, `pip-audit -r requirements.txt`, redacted full-history `gitleaks`, and CodeQL.

---

## 2. `DB4` · `timetable_entries_teacher_id_fkey` Index Verification

Verified in isolated PGlite against the final 32-entry schema (`SET enable_seqscan = off`):

- Existing index: `idx_timetable_entries_teacher_slot` (`CREATE INDEX ... ON public.timetable_entries USING btree (teacher_id, time_slot_id) WHERE (teacher_id IS NOT NULL)`).
- `WHERE teacher_id = $1 AND time_slot_id = $2` → **Index Scan using `idx_timetable_entries_teacher_slot`**.
- `WHERE teacher_id = $1` → **Bitmap Index Scan on `idx_timetable_entries_teacher_slot`**.

**Decision:** Do **not** add a redundant non-partial `(teacher_id)` index right now. Re-check on live production row counts with:

```sql
EXPLAIN (ANALYZE, BUFFERS)
SELECT id FROM public.timetable_entries WHERE teacher_id = '<sample-teacher-uuid>';
```

Add a dedicated index only if live plans show unacceptable sequential scans on `teacher_id IS NULL`.

---

## 3. `A4` · Dedicated Render Queue Worker Split (When Capacity Permits)

Currently `render.yaml` runs `ReviewWorker` inside the `plan: free` web service (`RUN_REVIEW_WORKER: "true"`). Do **not** disable the in-process worker until a separate worker service is live and passing `review_worker_health()`.

1. **Baseline metrics first:** Record queue age, peak RSS memory, and web p95 latency during a timetable generation + allocation run.
2. **Provision worker service on Render (paid worker plan):**
   - `buildCommand`: same Python/OR-Tools + backend build as `fyimp-backend`.
   - `startCommand`: `npm run start:worker --workspace=backend`.
   - Copy required env vars (`SUPABASE_*`, `UPSTASH_REDIS_REST_*`, `OPENBLAS_NUM_THREADS=1`, `OMP_NUM_THREADS=1`, `NODE_ENV=production`).
3. **Cutover sequence:**
   - Start the dedicated worker and confirm `SELECT public.review_worker_health();` returns `true` for > 5 minutes.
   - Flip `RUN_REVIEW_WORKER` to `"false"` on the web service (`fyimp-backend`) and redeploy.
   - Restart the worker mid-job in staging to verify lease expiry and recovery without duplicate commits.

---

## 4. `T2` · Production-Build E2E & Native Expo Device Checklist

Keep fast fixture Playwright tests (`npm run test:browser`), and add these release verifications against a disposable staging API + database:

- **Web production build (one critical journey per role, asserting stored DB rows):**
  - Student: login → onboarding gates → registration preference submission → verify `registration_preferences` row.
  - HOD: create/edit course (`enforce_min_enrollment` toggle) → mark period attendance → verify `courses` and `period_attendance_sessions` rows.
  - Director: update campus settings (`semester_parity`) → run allocation (verify min-enrollment cancellation summary & `allocation_metadata`) → verify promotion flips parity exactly once.
  - Teacher: save internal assessment book → verify revision increment and conflict detection.
- **Native Expo device/emulator (not covered by browser viewport tests):**
  - Record attendance offline → reconnect → verify retry succeeds once with no duplicates.
  - Sign out of Account A with pending queue work → sign in as Account B → verify Account A's queue is not replayed under Account B and caches are isolated.
- **Manual accessibility & visual sweep (`U1`, `U2`, `Q5`):**
  - Keyboard-only (`Tab`/`Enter`/`Space`/`Escape`) check on `PeriodMarkingTab`, `BlueprintTab`, `CourseSelect`, student track cards, teacher dropdown, and `SuccessStatusToast`.
  - Confirm `/dashboard/student/register-number` renders no empty pill for Semester 1 students.
  - Check both light/dark themes, 200% zoom, and screen-reader announcements.

---

## 5. Deferred Non-Blocker Follow-Ups (Tracked Separately)

- `executeElectiveRound` (`backend/src/modules/allocation/round-evaluator.ts`): decide whether a skipped duplicate candidate in the same round should advance to the next eligible student instead of consuming a `winnersCount` slot.
- `period-attendance.service.ts:400`: neutralize `${assignError.message}` inside `InternalServerErrorException`.
- `HealthController.checkDatabase()`: optionally require `data.schema.decemberReleaseVersion === 1` after `20261228000000` is applied in production.
