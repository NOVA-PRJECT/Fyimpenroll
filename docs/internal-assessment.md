# Teacher internal assessment

## Rollout for 21 December 2026

Use a staging copy first. Pause assessment writes and take a recoverable backup. A new database uses the baseline bootstrap, which includes the release. For an existing installation, check which steps are already present. Never replay the lifecycle or November bundles on a database that already has them.

1. Confirm the November review release is installed. If needed, apply [assessment tables](../supabase/migrations/20261220000000_internal_assessment.sql) followed by [the batch mark book](../supabase/migrations/20261220010000_assessment_book.sql). Skip the steps already installed. Only databases that had the earlier redundant `register_number` alongside `cap_application_number` need the [guarded cleanup](../supabase/migrations/20261220020000_remove_redundant_register_number.sql).
2. Apply [the assessment release](../supabase/changes/assessment_release.sql) once as the database owner. It retires the old write routine and advances component revisions without changing marks. Open editors must reload before saving. Older clients using create or save must upgrade to batch writes.
3. Apply [the register number migration](../supabase/migrations/20261221000000_rename_cap_to_register_number.sql) once as the database owner to rename `students.cap_application_number` to `students.register_number` (with case-insensitive uniqueness). Check that `SELECT public.production_readiness()` returns `ready` and `schema.compatible` as `true`, `schema.assessmentVersion` as `1`, and `schema.registerNumberVersion` as `1`. The new API refuses readiness on older versions. Rehearse a stale edit and a valid assigned-teacher save with synthetic data. If a transaction fails, roll it back and investigate the missing prerequisites before retrying.
4. Publish the matching web, API and mobile builds together. Policy version 2026-12-21 requires renewed acceptance. Check the public policy and terms links and review the consent flow on both platforms. Resume writes only after the health endpoint is ready. Keep external AI disabled during initial verification.
5. If rollback is needed, pause writes and coordinate recovery with the database owner. Preserve any later edits. Do not restore the unversioned writer or reset revisions to make an old editor work.

## Provider approval and configuration

External assessment processing is off unless ASSESSMENT_AI_APPROVED is exactly true on the API. Mark entry and saving work without AI. Before enabling generation, the institution should confirm the provider and model, processing regions, retention and deletion terms, handling of minors, authorized staff, export handling and helpdesk procedure. Publish the approved details in the notice and renew consent for substantive changes. A configured key alone does not authorize processing.

For Gemini, configure GEMINI_API_KEY in the host secret manager. The default model is gemini-3.1-flash-lite. GEMINI_ASSESSMENT_MODEL overrides it. Alternatively, with no Gemini key, set ASSESSMENT_AI_URL to the approved HTTPS chat completions endpoint, plus ASSESSMENT_AI_MODEL and ASSESSMENT_AI_KEY as needed. Keep keys server-side. After approval, enable the flag and restart the API. Disable it and restart to suspend external processing.

The optional live check uses provider quota and fictional data. After building the backend, run node --env-file=backend/.env scripts/check-assessment-gemini.cjs only in an approved environment. Local tests use a simulated provider.

## Data sent to the provider

Each generation sends one interpretation request containing teacher instructions, component names and temporary labels. FYIMP checks for known identifiers before sending. Free text may still contain private information, so teachers must omit it. No student rows, aliases, rankings, percentages, marks or database IDs are included as structured inputs.

FYIMP validates the plan, compares percentages on the server, rechecks the roster and saved marks and calculates totals. The provider never selects students or calculates their results. Audit logs record operational metadata. Draft instructions use tab storage scoped to the teacher and paper. Opening the updated portal removes legacy persistent drafts while preserving director timetable settings. Clearing the box or signing out removes the draft.

## Teacher workflow

Open **Internal Assessments** and select an assigned paper in the sidebar. Teachers assigned to the same course, campus, year, semester and term version share the mark book. Use the gear beside a paper to add, edit or remove components. Give each a unique name and positive maximum. **Apply changes** saves the components immediately. Removing a component permanently deletes its marks when you apply. Unsaved marks in other columns stay editable.

Enter whole numbers for marks and component maximums. Press Enter to select the next student’s mark. The focus button in a component header opens a two-column view with the same edits. Saved books stay in the session cache when switching tabs or papers. Use **Reload marks** to fetch fresh data. Clear a cell to remove a mark. **Save marks** commits only the edited marks in one transaction. Switching papers or tabs with unsaved marks prompts you to save, discard or stay. If another teacher saved first, copy your pending edits and discard the stale edits and reload the paper before retrying.

Open **Final Marksheet** and describe the components to count in English. For example, “Use the best two exams, the best assignment and the better of seminar or viva. Always include the debate.” Select **Generate final marks**. The dashboard shows the AI’s own explanation above the verified selection rules. FYIMP builds the rules summary from validated groups and exclusions. Only the structured selections affect marks. The explanation is omitted if it fails the display checks. If AI asks a question, edit the instructions and retry. Each candidate component must have a saved mark for each student. **Review missing marks** returns to the relevant cells and preserves the prompt.

Best scores are compared as percentages. Ties prefer the earlier component in the displayed list. FYIMP divides the sum of selected scores by the sum of selected maxima, scales to 50 and rounds the final value up to a whole mark. Check the selected components in the results before downloading the Excel workbook. Green borders identify the scores used for each total out of 50. Changing the prompt or marks clears the previous result.
