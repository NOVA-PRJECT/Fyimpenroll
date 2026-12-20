# Teacher internal assessment

## Setup

Existing installations that already ran the original assessment migration only need [the batch mark book migration](../supabase/migrations/20261220010000_assessment_book.sql). If installing the module for the first time on an existing database, apply [the original migration](../supabase/migrations/20261220000000_internal_assessment.sql) first. Fresh installations include both in the baseline bootstrap.

The mark book and CSV use the existing `students.cap_application_number` as the register number.

If the earlier batch migration already added `students.register_number`, run only [the cleanup migration](../supabase/migrations/20261220020000_remove_redundant_register_number.sql). It skips an absent column and stops if the column contains data.

Configure these backend variables and restart the API.

- `ASSESSMENT_AI_URL` is the full HTTPS URL of an approved Chat Completions endpoint. It must accept JSON object mode and `store: false`.
- `ASSESSMENT_AI_MODEL` names the model deployed there.
- `ASSESSMENT_AI_KEY` supplies the bearer token when required.

Use a provider configured for no retention, including request logs. The API transmits anonymous row aliases, component UUIDs, percentage scores and temporary groups. It excludes student identifiers, names and free-text component labels. Each response must map every alias to an array of selected UUIDs. Missing configuration blocks generation. Component creation and mark entry remain available.

## Teacher workflow

Open **Internal Assessments** and select an assigned paper in the sidebar. Teachers assigned to the same course, campus, year, semester and term version share the mark book. Use the gear beside a paper to add, edit or remove components. Give each a unique name and positive maximum. **Apply changes** updates the columns locally.

Enter scores with up to two decimal places. Clear a cell to remove a mark. **Save all changes** commits all edited marks and components in one transaction, including removal of marks belonging to deleted components. Switching papers or tabs prompts you to save, discard or stay. If another teacher saved first, copy your pending edits and reopen the paper before retrying.

Choose **Selection rules** and make one group per decision. For example, choose the best two exams, add a best-one assignment group, then add a seminar/viva alternative. Use a mandatory group for anything that must always count. Select each component at most once. Click order sets tie priority, shown by the numbers beside checked components. Every candidate in a group needs an entered score for every student. Zero counts as an entered score.

**Generate marks out of 50** checks selections against exact score ratios and rereads the roster and marks. The backend divides the sum of selected scores by the sum of selected maxima, scales to 50 and rounds once to two decimals. Invalid selections or changes during generation stop the sheet. Download the CSV before closing. Only component definitions and entered marks persist in the assessment tables. Audit events in `system_logs` omit scores, rules and selections.
