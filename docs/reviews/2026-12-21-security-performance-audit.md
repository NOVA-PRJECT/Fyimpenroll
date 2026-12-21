# FYIMP Portal security and performance audit

**21 December 2026 · branch `codex/internal-assessment` · commit `83dd6ef`**

**Release recommendation — hold the assessment rollout.** An older save operation can silently overwrite another edit, and the release checks can approve a database missing the entire marks module. The SQL packaging check and a lifecycle test also fail. Resolve findings 1–4 before enabling assessments for real classes. The other findings can be tracked separately.

This is a local engineering review. I used synthetic records, a simulated AI provider and a disposable database. I did not contact the live portal, read student backups, run migrations on a hosted database or change application behaviour. Impact ratings below are engineering priorities for this release. A configuration risk does not establish that anyone has accessed data improperly.

## 1. Protect marks against lost updates

**High · reproduced · API and database**

The teacher screen sends a versioned batch. The API also accepts the earlier single-component save. Both check teaching authority, but only the batch checks the revisions and advances them when marks change. A transaction lock orders writes. It cannot tell whether the second writer saw the first writer's change.

I used the normal assigned-teacher fixture in PGlite and saved one synthetic mark through both implementations.

| Operation | Mark stored | Component revision | Outcome |
| --- | ---: | ---: | --- |
| Create the column and initial mark through the batch operation | 4 | 0 | Saved |
| Update through the earlier save operation | 6 | 0 | Saved without advancing the revision |
| Save the original screen's edit using revision 0 | 8 | 1 | Accepted and replaced the 6 |

The current web client uses the batch path. The demonstrated risk applies when both implementations are used. The frequency of legacy use is unknown.

**Fix.** Check client usage, then retire the old write path or require every writer to check and advance the same revision in one transaction. A revision increment alone leaves an older client free to submit a stale edit. Add a mixed-client regression that expects a conflict and verifies the first committed change survives. Keep roster and assignment checks in the transaction.

Evidence in `backend/src/modules/faculty/assessment.controller.ts` lines 40–47 and 86–95, `supabase/migrations/20261220000000_internal_assessment.sql` lines 45–92, `supabase/migrations/20261220010000_assessment_book.sql` lines 24–49 and `frontend/src/app/dashboard/teacher/AssessmentPanel.tsx` lines 480–484.

## 2. Make readiness match the installed release

**High · reproduced · API and database**

The database compatibility check targets the November release. In an otherwise complete bootstrap with both assessment migrations omitted, `production_readiness()` returned `ready=true` while the marks table was absent. The API's database check accepts that response. Other checks such as worker health still run independently.

**Fix.** Add a forward migration for a versioned assessment capability. Check for both tables, the revision column, required routines and service-role grants. Make deployment fail or keep the feature disabled when that capability is missing. Test a full install, each partial upgrade and an older database. Verify the feature with an assigned teacher using test data. Keep unrelated health checks independent if the feature is optional.

Evidence in `supabase/changes/review_readiness.sql` lines 53–79, `supabase/baseline/bootstrap.psql` and `backend/src/modules/health/health.controller.ts` lines 56–60.

## 3. Align the privacy notice with internal assessments

**High before real-class use · confirmed documentation gap · product and data owner**

The public notice limits use to electives, schedules, attendance and updates. It distinguishes official examination records, but does not explain that FYIMP stores internal marks or that an optional provider processes assessment instructions, component names and relative rankings. The provider receives shuffled temporary student aliases for selection. The code omits the roster from interpretation and omits raw marks and names from ranking requests. Free-text screening and the teacher warning reduce disclosure risk. They cannot guarantee every prompt is free of identifiable information.

**Fix.** Confirm the approved provider, processing location, retention, access and deletion process with the institution. Update the public notice and versioned consent flow before real-class use. Keep AI disabled until the intended data flow is approved. Prefer local ranking as described in finding 5. Verify the published storage-location statement against the actual services. This audit did not determine legal compliance or confirm that any live data was sent.

The screen saves every change to the teacher's prompt in local storage before server validation. Normal logout clears this data, and the help text explains how to erase it. Closing the tab alone may leave a draft on a shared machine. Default to memory or tab storage, or offer explicit opt-in with expiry. Test closing the tab, switching users, logout and interrupted sessions.

Evidence in `frontend/src/app/privacy-policy/page.tsx` lines 134–169, `backend/src/modules/consent/consent.constants.ts`, `docs/internal-assessment.md`, `backend/src/modules/faculty/assessment-selection.ts` lines 102–137 and 161–205, `frontend/src/app/dashboard/teacher/AssessmentPanel.tsx` lines 184–195, 225 and 612–617, and `frontend/src/core/security/session-navigation.ts` lines 5–11.

## 4. Restore reproducible release checks

**High for release reliability · reproduced · CI and database**

| Check | Result | Change and acceptance test |
| --- | --- | --- |
| Prerequisite SQL package | Still fails after converting a scratch copy to LF. The checked-in bundle has older rules for opening the manual timetable editor after publication or generation. | Review the intended December behaviour, regenerate the package from approved sources, then test the supported upgrade and fresh install against the same scenarios. |
| Review release SQL package | Fails on this Windows CRLF checkout and passes with LF. | Pin SQL line endings in Git or normalize both inputs and expected output. Run both package checks on Windows and Linux. |
| Lifecycle regression | Expected 21 tables and found 23. I reproduced 21 without the two assessment migrations and 23 with them in this fixture. | Replace the brittle count with assertions on the required tables, grants and retired routines. Keep the lifecycle fixture distinct from the full 29-table bootstrap. |

The workflow checks the packages before running regressions. A failed package check can prevent the later checks from reporting. Run independent checks as separate jobs. Review a generated diff before committing and use forward migrations for existing installations. Do not replay historical bundles on a live database.

Evidence in `.github/workflows/production-checks.yml` lines 84–86, `scripts/build-review-release.cjs` lines 14–18, `scripts/build-review-prerequisites.cjs` lines 66–69, `supabase/changes/review_missing_prerequisites.sql` near line 82, `supabase/changes/manual_timetable.sql`, `supabase/migrations/20261218000000_manual_editor_after_any_generation.sql` and `tests/semester-lifecycle.test.cjs` lines 12–16 and 51–54.

## 5. Reduce external calls for final marksheets

**Medium · measured request counts · API**

The server already ranks each group, handles ties and verifies that the provider returned exactly the expected choices. It sends the rankings out in batches anyway. Each request has a 25-second timeout. Two selection batches can run concurrently. I measured these counts using the compiled selector with six mandatory components, complete marks and a local simulated provider.

| Students | Provider calls including interpretation | Sequential rounds at concurrency two |
| ---: | ---: | ---: |
| 30 | 2 | 2 |
| 120 | 5 | 3 |
| 300 | 11 | 6 |

For 300 students, six rounds taking almost 25 seconds each could occupy about 150 seconds before database work. This is a timeout-based scenario. No provider latency or bill was measured. More than 15 included components can shrink each batch further.

**Fix.** Interpret the instructions once, validate the plan, then choose the top entries locally using the existing exact comparator and tie order. Keep the second roster and marks check before returning the sheet. Add an overall deadline, cancellation and a per-teacher limit for generation. Verify identical scores, ties, missing marks and conflict behaviour across existing fixtures. Target one external call per successful generation, with no student-level ranking sent.

Evidence in `backend/src/modules/faculty/assessment-selection.ts` lines 50–55 and 137–218, `backend/src/modules/faculty/assessment.controller.ts` lines 100–117 and `frontend/src/app/dashboard/teacher/AssessmentPanel.tsx` lines 250–270.

## 6. Bound report memory and clarify size limits

**Medium · measured locally · reporting**

The credit-ledger exporter holds the result rows, sanitized rows, ExcelJS workbook and output buffer in memory. The API permits two simultaneous reports across these controllers and one per user in each process. The attendance statement has a cell budget. The generic renderer has no equivalent check on final cell count.

| Synthetic rows × 12 text columns | CSV time | XLSX time | Fresh-process XLSX time | Fresh-process peak RSS |
| --- | ---: | ---: | ---: | ---: |
| 1,000 | 28 ms | 260 ms | 494 ms | 136 MiB |
| 5,000 | 55 ms | 793 ms | 909 ms | 211 MiB |
| 10,000 | 111 ms | 2,337 ms | 2,731 ms | 334 MiB |

I called the compiled `ExportService.renderOutput` with in-memory rows. The first two timing columns share one process. The fresh-process runs used one Node process per size, with baseline RSS of 96, 103 and 110 MiB respectively. Peak RSS includes the process and libraries. These are individual observations during other local work, excluding SQL and network time. They do not establish production capacity.

A separate query-builder simulation returned 19,999 rows in 21 calls. Exactly 20,000 rows without an explicit count caused the safety guard to throw after 20 calls. This prevents silent truncation, but the caller cannot distinguish a full report at the boundary from a larger one. Even a 19-row result required a second empty request.

**Fix.** Stream rows and the workbook where practical, enforce a final cell budget, and offer CSV or smaller time ranges. Fetch one extra row to distinguish the exact limit from overflow and return a clear size error. Keep short-page handling safe when the server's page cap is lower than requested. Test 19,999, 20,000 and 20,001 rows, a lower provider cap and two simultaneous exports. Compare peak RSS and API response times while the worker is busy.

Evidence in `backend/src/modules/credit-ledger/export.service.ts` lines 22, 99–105, 192–202 and 225–232, `backend/src/modules/period-attendance/attendance-export.service.ts` lines 49–79 and 259, `backend/src/core/security/export-budget.interceptor.ts` and `backend/src/core/database/pagination.util.ts` lines 18–66.

## 7. Tighten deployment and browser protections

| Priority | Observation | Recommended change and verification |
| --- | --- | --- |
| Medium | Production permits inline scripts across the web app. The header also blocks framing and omits development-only eval. See `frontend/next.config.ts` lines 6–8 and 72. | Trial a stricter policy in report-only mode. Use per-request nonces on dynamic routes and a compatible hash strategy for static content. Test hydration, theme setup, login, recovery and PWA installation. Measure rendering cost before switching static routes to dynamic rendering. |
| Medium | The mobile build check accepts HTTP for the API, Supabase and portal. The API client attaches a bearer token. The alternative assessment provider also accepts a configured URL without an HTTPS check. These are configuration risks. No actual insecure deployment was established. | Require HTTPS for release builds and the approved provider host. Limit development exceptions to explicitly enabled local endpoints. Add negative configuration tests. See `mobile/scripts/check-config.cjs` lines 6–13, `mobile/src/api/client.ts` lines 55–82 and `backend/src/modules/faculty/assessment-selection.ts` lines 29–51. |
| Medium | Shared limiting and caching depend on optional Redis settings. The checked-in Render blueprint does not declare them. Missing configuration leaves per-process counters and no shared data cache. The deployed environment may supply settings independently. | Document the intended mode, verify the actual ingress hop count and origin list, monitor fallback events, and require working shared limits before scaling out. Keep bounded local fallback. See `render.yaml`, `backend/src/core/security/rate-limiter.service.ts` lines 40–63 and `backend/src/core/cache/data-cache.service.ts` lines 56–61 and 112–115. |
| Medium | The checked-in CI workflow runs patch regressions but has no explicit current advisory check. The November advisory register predates this checkout. The local registry request failed DNS resolution. | Run a fresh lockfile audit in networked CI, include the Python environment, record reviewed exceptions with expiry dates and keep the patch regression tests. Treat a failed advisory lookup as incomplete. See `.github/workflows/production-checks.yml`, `patches/README.md` and `requirements.txt`. |

## 8. Measure and reduce delays under concurrent use

**Medium · database and worker.** The assessment procedures use the same transaction-wide advisory lock as other campus operations. They acquire it directly, after the November instrumentation was installed. The existing benchmark omits assessment saves. A shared lock is a correctness safeguard, and the local single-connection test cannot measure competing transactions. Add assessment saves to the instrumented paths and benchmark simultaneous classes, attendance, promotion and allocation in isolated PostgreSQL. Record wait time separately from execution time. Preserve invariants before considering narrower locks.

Using `tests/helpers/final-database.cjs`, I published one synthetic period per roster, submitted all present, then submitted five revisions. Median times for those five updates were **307 ms at 30 students, 623 ms at 120 and 1,483 ms at 300**. PGlite ran alongside build work. Use these results to choose staging workloads only. They do not predict production latency. See `supabase/changes/review_readiness.sql` lines 29–46, both assessment migrations and `scripts/benchmark-review-locks.cjs`.

The API and worker share a service in `render.yaml`. The worker backs off to 30 seconds between idle checks. Timetable generation uses one solver worker in this mode and can spend 240 seconds on its first attempt plus 60 on a partial retry. Measure enqueue-to-start time, request latency, memory and heartbeat gaps with an export in progress. Consider waking the worker on enqueue while keeping durable polling. Separate the worker only if the measurements justify it. See `backend/src/core/jobs/review-worker.ts` lines 10–57 and `backend/src/modules/timetable/solver/job.ts` lines 205–220.

**Medium · protected requests.** An ordinary campus user with a known role goes through provider verification, profile lookup and term lookup in sequence, with a further consent read when needed. Dashboard middleware can also request a session before page data loads. The response cache sits after the guard. The timing field labelled total starts after authentication, and database counters start in the interceptor. They omit guard reads. Measure end-to-end time from HTTP entry through response completion, tag authentication separately and profile duplicate reads on the same navigation. Combine compatible database reads while retaining fresh authorization and revocation checks. See `frontend/middleware.ts` lines 11–22, `backend/src/core/auth/guards/auth.guard.ts` lines 38–112, 184, 240 and 277, and `backend/src/core/cache/data-cache.interceptor.ts` lines 12–31.

**Low · rate-limit bookkeeping.** Every check scans all local counters for that limiter, even when Redis is available. With prefilled, unexpired synthetic maps, six runs of 1,000 local checks took 0.9–5.9 ms at 10 entries and 172–217 ms at 9,999 entries. No traffic was generated. Use incremental expiry or scheduled cleanup with a bounded scan. Retain the capacity limit, exact expiry and fail-closed behaviour. See `backend/src/core/security/rate-limiter.service.ts` lines 21–38 and 116–127.

**Low · web rendering.** The marks grid renders every visible student and column. A 300-student, 20-component book implies 6,000 editable cells before filtering. Profile typing, focus and scrolling on a low-memory device before adding row virtualization. Preserve tab navigation, focus entry and unsaved edits. The largest measured JavaScript chunk was lazy-loaded ExcelJS at 932,212 bytes raw and 255,622 bytes gzip. Keep it out of initial navigation. See `frontend/src/app/dashboard/teacher/AssessmentPanel.tsx` lines 92, 353–363 and 583–590.

**Low · mobile reliability.** The API timeout is cleared once fetch returns, before JSON or text consumption. On runtimes that return headers before the body finishes, this leaves body reads outside the deadline. Test a slow body on both target platforms and propagate cancellation through parsing. The owner-scoped encrypted queue caps actions at 50 but rewrites the remaining array after each successful sync. Test large rosters on real devices, bound serialized bytes and keep durable acknowledgements. See `mobile/src/api/client.ts` lines 28–35 and 109–118, `mobile/src/lib/offline-queue.ts` and `mobile/src/context/OfflineQueueContext.tsx`.

## Verification record

The inventory covered 493 tracked paths across the NestJS API, Python solver, Next.js portal and PWA, Expo app, contracts, SQL, scripts, patches, vendor wrapper, tests, CI and deployment configuration. I counted 125 HTTP method decorators in 18 controllers. The review combined repository-wide inventory and pattern checks with manual review of selected data flows, build checks, existing regression suites and isolated measurements. It was not a line-by-line proof of every route or third-party package.

| Check | Observed result |
| --- | --- |
| Runtime | Node 24.19.0, npm 11.17.0 and OR-Tools 9.11.4210. Python CP-SAT import passed. |
| `npm test` | Backend built. Of 204 tests, 202 passed, one failed and one was skipped. The lifecycle failure is covered in finding 4. The real PostgreSQL concurrency suite requires a dedicated disposable database. |
| Browser fixtures | The default Edge launch failed here. All 27 Playwright tests passed in Chrome in 1.8 minutes with a separate local fixture port, 60-second default timeout and a test-server wrapper. These exercise test fixtures, not a deployed stack. |
| Web build | Windows denied Turbopack's junction creation. `npm run build --workspace=frontend -- --webpack` passed including TypeScript and 15 static pages. Recheck the configured default build on CI. |
| Mobile | Type check passed. Android and iOS offline exports passed with placeholder public configuration and one Metro worker. Expo reported 5.3 MB and 5 MB of Hermes bytecode respectively. Native installation and device responsiveness were not tested. |
| SQL | Fresh in-memory bootstrap reported ready. All 29 public tables had row-level security enabled. No public-schema table grants to PUBLIC, anon or authenticated appeared in the fixture. Neither client role had execution rights on any of 34 public security-definer functions. Hosted grants, storage configuration and policies were outside the test. |
| Dependencies | The local patch regressions passed. I compared 1,136 installed package manifests with lockfile versions. The only literal version mismatch was a leading v on the same core-analytics version. An empty nested decoder lock entry lacked an on-disk manifest. The linked decoder regression passed. Version matching does not verify package contents or current advisories. |

**Controls worth retaining.** The application checks provider identity and current role data, uses HttpOnly session cookies, checks mutation origins for cookie sessions, scopes cached reads, restricts export concurrency and validates spreadsheet values. The PWA tests cover bypassing private API traffic. The native queue uses SecureStore, verifies ownership and rejects offline campus sign-in. The AI flow rechecks the authoritative roster and marks before returning a result.

**Remaining release evidence.** Run the configured production build and a fresh dependency check in CI. Run `npm run test:postgres` and `node scripts/benchmark-review-locks.cjs` only against an isolated test database. The helper resets schemas. Use synthetic staging workloads for multi-campus contention, real browser timing, worker overlap and memory limits. Verify deployed origins, Redis, storage, backup retention, provider settings and grants separately. No live penetration testing, load testing, cloud configuration review or historical Git secret scan was performed.

**Reference guidance.** [Next.js content security policy](https://nextjs.org/docs/app/guides/content-security-policy) covers nonce-based rendering. [OWASP browser storage guidance](https://cheatsheetseries.owasp.org/cheatsheets/HTML5_Security_Cheat_Sheet.html#storage-apis) explains persistence tradeoffs. [npm audit documentation](https://docs.npmjs.com/cli/v11/commands/npm-audit/) describes the advisory registry dependency. Measurements and findings above come from this checkout.
