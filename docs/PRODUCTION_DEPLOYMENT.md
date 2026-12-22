# Update the live Fyimpenroll deployment

## Security and performance release checks

- Set the web host's `BACKEND_URL` and `NEXT_PUBLIC_SUPABASE_URL` to HTTPS origins. The proxy runs from `frontend/src/proxy.ts`. Use Node hosting for dynamic pages and never cache an HTML document independently of its nonce header. Keep `FYIMP_LOOPBACK_TEST` unset in any deployed environment. CI uses the flag and a loopback mock only for its disposable build. Never promote this build artifact.
- Use HTTPS for all three mobile service origins. For emulator development only, set `EXPO_PUBLIC_ALLOW_LOCAL_HTTP=true` and use localhost, a loopback address or the Android emulator host `10.0.2.2`. Release configuration always rejects insecure URLs.
- Set `UPSTASH_REDIS_REST_URL` and `UPSTASH_REDIS_REST_TOKEN` through the host's secrets UI. Use the same dedicated instance across replicas. The readiness label indicates configuration only. Verify shared enforcement across two staging replicas, then simulate a disconnect in staging and check the fallback warning and local limits. Restore connectivity and confirm shared limits resume. Each replica keeps its own bounded counters during an outage.
- New application audit events retain internal actor and target IDs, event type, role, time, result and selected counts or flags. Free-form updates, contact information, IP addresses, register numbers and user agents are omitted. Existing records, pending messages, backups, infrastructure logs and separate consent records remain under the existing retention policy.
- Registration reports accept up to 20,000 source rows. Spreadsheet output allows 450,000 cells including headers and 24 MiB of uncompressed field values. Large Excel reports use a background thread while the HTTP request remains open. CSV is available in the HOD view. Test two simultaneous exports and a solver run on staging before increasing limits. Restrict report ranges if the host has limited memory.
- Require the production checks and security checks on protected branches. Enable code scanning for the repository and configure GitHub rules to block high and critical CodeQL alerts. npm checks fail on high or critical advisories. The Python scan fails on any known advisory or incomplete resolution. Investigate scanner failures. Review Dependabot PRs with the full test suite before merging.

### Deployment checks and monitoring

- Before pushing to main, verify that Render shows **After CI Checks Pass**. The Blueprint requests this setting after sync. An existing service can still use its earlier setting. Verify Vercel production promotion is gated on successful checks where supported, or use a preview and promote manually after the checks pass.
- Keep the existing 10-minute cron. Use the Render backend's HTTPS `/api/health/ready` endpoint for monitoring and alert on timeouts or non-200 responses. The basic `/api/health` endpoint only checks that the API responds. Check the cron execution history and confirm a fresh worker heartbeat after deployment. If readiness fails, check the service logs, `RUN_REVIEW_WORKER=true`, and database connectivity. Do not post credentials or student records in alerts.
- After registration and again after assessments, compare results from the read-only `supabase/index_usage_review.sql` on the same database. Check for statistics resets, index rebuilds and infrequent maintenance or foreign key lookups before removing any index.

### Optional assessment concurrency rollout

The default database bootstrap retains the existing exclusive global lock. The PostgreSQL CI job exercises the proposed change on its disposable database and benchmarks both modes. Never point that job at application data. Review job results for independent courses, stale edits, teacher revocation, attendance and promotion. Review the lock benchmark artifact for the two assessment workloads and wait samples. Five iterations per mode are a smoke test, not a capacity forecast.

After those checks pass, pause mark writes, confirm the schema is ready, and have the database owner apply `supabase/changes/assessment_locking.sql` once in staging. Verify two concurrent classes and a competing edit in one class. Verify an assignment removal prevents the next save. Repeat the approved procedure for production only after staging acceptance. All existing lifecycle writers must retain the exclusive global lock. To revert, pause writes and run `supabase/changes/assessment_locking_rollback.sql` as owner. Both scripts leave marks and revisions intact.



Deploy updates to the existing Render Free backend and Vercel portal from **`main`**. The manual timetable fallback is part of the application on this branch. The worker runs inside the API.

## 1. Find the release on main

In PowerShell:

```powershell
Set-Location 'C:\Users\Muhammed Zayyan P V\Fyimpenroll'
git switch main
git fetch origin
git status --short --branch
git log -1 --oneline origin/main
```

For the timetable release, use the SHA already on GitHub. In the existing Render service and Vercel project, verify the production branch is `main` and note the currently live SHAs before changing any settings. If both hosts already show the target SHA, go directly to step 5. If only one has deployed it, update the other.

## 2. For future changes, test and push main

Skip this step when deploying a commit already on GitHub. Before starting new work on a clean checkout, run `git pull --ff-only origin main`. Review new and modified files, run `npm test` and the builds for the components you changed, and check any release-specific settings in step 3 before pushing.

```powershell
git status --short
git add -A
git diff --cached --name-status
git diff --cached --check
```

Review the staged list for credentials, local environment files and scratch output. Once it matches the intended release:

```powershell
git commit -m "Describe the production update"
git push origin main
git rev-parse HEAD
```

A push to `main` starts the GitHub production checks and can trigger both hosts. Confirm **database-concurrency**, **browser-regressions** and **production-build** pass for that SHA. [Production checks](../.github/workflows/production-checks.yml)

## 3. Apply the settings that changed for this release

**Render.** In your existing Free backend service, verify these three environment settings. If a setting already matches, skip it. If the service follows the Blueprint, verify the values after sync. For a manually managed service, enter the values in its Environment settings.

| Setting | Value |
|---|---|
| `RUN_REVIEW_WORKER` | `true` |
| `OPENBLAS_NUM_THREADS` | `1` |
| `OMP_NUM_THREADS` | `1` |

The first setting starts queue processing alongside the API. The other two limit numerical-library threads on the shared free instance. Compare the existing build command against [render.yaml](../render.yaml), particularly the Python OR-Tools install and import check. The API start command is `npm run start:prod --workspace=backend` and the health check path is `/api/health/ready`. If an older live revision lacks this readiness route, switch the health check with the new deployment. Saving environment settings can trigger a deployment of the currently watched commit. Verify the final SHA in step 4.

**Supabase.** You already ran the standalone workflow patch. If you ran it through `COMMIT;` successfully, proceed to the application deployment. If you are unsure because the SQL Editor displayed only the function signature, use the read-only check at the end. This release's embedded worker needs no additional SQL.

**Password recovery.** If this is the first live version of the November token-hash recovery flow, have the [reset-password email template](../supabase/templates/recovery.html) ready. Switch the existing project's recovery template when the updated portal goes live. If production already uses this template and the correct Site URL, skip this setting.

## 4. Deploy the same main commit to both hosts

1. Copy the target commit SHA from GitHub’s `main` branch. Use that SHA for both deployments.
2. Open **Render → existing backend → Events/Deploys**. If the push already triggered a deploy for that SHA, follow it. Otherwise manually deploy that commit to the existing service. Look for `Queue processing enabled in the API process` in the new instance's logs.
3. Open **Vercel → existing portal → Deployments**. Follow the **Production** deployment for the same SHA. If it did not trigger, deploy that revision through the project's existing production workflow. A redeploy of an older Vercel deployment rebuilds its older revision. Confirm the live alias is `fyimpenroll.vercel.app`.
4. The hosts may build in parallel. Treat the rollout as complete only after the API is ready and the portal domain points to the matching release. If you control promotion manually, check the direct API first and then promote the portal.

The web and installed PWA receive the Vercel release. If you also distribute a native mobile app and want to ship the mobile source changes included here, use your existing native release channel for the updated build.

## 5. Verify the live update

Copy the backend origin from the existing Render service, then run:

```powershell
$apiOrigin = Read-Host 'Paste your existing Render API origin (https://...)'
Invoke-RestMethod "$($apiOrigin.TrimEnd('/'))/api/health/ready"
Invoke-RestMethod 'https://fyimpenroll.vercel.app/api/health/ready'
```

Both should return `status = ready`, `database = true`, `solverAndRules = true`, and `worker = true`. Allow the Free service to wake on the first request. If `worker` stays false, check the deployed SHA, the startup log and `RUN_REVIEW_WORKER=true`. If only the Vercel URL fails, check the existing project's production `BACKEND_URL` against the Render origin.

Sign in with a test account. Open **Director → Course Allocation** and verify the existing cohort's status loads. On a test cohort, a waiting job should show **Queued**, then **Running**, then its final result. Use a fresh recovery email to verify the password-reset flow if the template changed. Use staging for deletion and cancellation race tests.

**If the update fails**, keep or restore the previous compatible deployment using the SHAs from step 1, or deploy a corrective commit if the previous app is incompatible with the installed SQL or recovery template. Check both health URLs again. Avoid replaying database migrations as an application rollback.

### Optional read-only confirmation of the applied SQL

```sql
SELECT
  public.production_readiness() AS database_readiness,
  strpos(pg_get_functiondef(to_regprocedure(
    'public.finish_review_job(uuid,uuid,text)')),
    'CASE WHEN complete THEN NULL ELSE left(p_error,2000) END') > 0 AS completion_fix,
  strpos(pg_get_functiondef(to_regprocedure(
    'public.cancel_review_job(uuid,uuid)')),
    'Job has already finished. Refresh its status.') > 0 AS cancellation_fix,
  strpos(pg_get_functiondef(to_regprocedure(
    'public.review_delete_accounts(text,uuid,uuid)')),
    'NOT (course_id=ANY(course_ids))') > 0 AS department_fix;
```

Expect all three fix flags to be true and database readiness to report ready. If a flag is false, check the selected project and consult the [existing-release upgrade instructions](../supabase/REVIEW_RELEASE_ROLLOUT.md) before applying further SQL.
