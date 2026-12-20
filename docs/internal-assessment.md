# Teacher internal assessment

## Setup

Existing installations that already ran the original assessment migration only need [the batch mark book migration](../supabase/migrations/20261220010000_assessment_book.sql). If installing the module for the first time on an existing database, apply [the original migration](../supabase/migrations/20261220000000_internal_assessment.sql) first. Fresh installations include both in the baseline bootstrap.

The mark book and Excel sheet use the existing `students.cap_application_number` as the register number.

If the earlier batch migration already added `students.register_number`, run only [the cleanup migration](../supabase/migrations/20261220020000_remove_redundant_register_number.sql). It skips an absent column and stops if the column contains data.

## Gemini setup

Set `GEMINI_API_KEY` in the ignored `backend/.env` file or the backend host's secret manager, then restart the API. The default model is `gemini-3.1-flash-lite`. Set `GEMINI_ASSESSMENT_MODEL` to override it. Never put the key in the frontend or in version control.

Run `npm run build:backend` and then `node --env-file=backend/.env scripts/check-assessment-gemini.cjs` from the project root for a live check with two fictional students. This uses API quota and does not access Supabase. Without a Gemini key, the previous `ASSESSMENT_AI_URL`, `ASSESSMENT_AI_MODEL` and `ASSESSMENT_AI_KEY` settings can still target an approved JSON Chat Completions endpoint.

## Data sent to the provider

1. The interpretation request includes the teacher's instructions, component names and temporary component IDs. Types and maximum marks are omitted. It contains no roster. The server checks for known student names, register numbers and common identifier patterns. These checks cannot detect every possible disclosure in free text.
2. Selection requests contain temporary component groups, fresh random student aliases in shuffled order, and relative performance levels within each group. Levels preserve percentage ordering and ties. Mandatory items carry a constant value. The selection requests omit raw marks, percentages, prompts, names and database IDs.
3. FYIMP validates the plan, checks each returned selection against saved marks, rechecks the roster and calculates the sheet. The alias mapping, prompt and interpretation stay in request memory on the server. The prompt is saved in local storage for the teacher and paper on this browser until cleared. FYIMP audit logs contain operational metadata only.

One generation uses one interpretation call plus one or more selection batches. Free-tier limits can interrupt generation. Aliases are pseudonyms. Do not enter confidential information in prompts or component labels. Review [Google's Gemini API terms](https://ai.google.dev/gemini-api/terms#unpaid-services) and your institution's data policy before using real classes.

## Teacher workflow

Open **Internal Assessments** and select an assigned paper in the sidebar. Teachers assigned to the same course, campus, year, semester and term version share the mark book. Use the gear beside a paper to add, edit or remove components. Give each a unique name and positive maximum. **Apply changes** saves the components immediately. Removing a component permanently deletes its marks when you apply. Unsaved marks in other columns stay editable.

Enter whole numbers for marks and component maximums. Press Enter to select the next student’s mark. The focus button in a component header opens a two-column view with the same edits. Saved books stay in the session cache when switching tabs or papers. Use **Reload marks** to fetch fresh data. Clear a cell to remove a mark. **Save marks** commits only the edited marks in one transaction. Switching papers or tabs with unsaved marks prompts you to save, discard or stay. If another teacher saved first, copy your pending edits and discard the stale edits and reload the paper before retrying.

Open **Final Marksheet** and describe the components to count in English. For example, “Use the best two exams, the best assignment and the better of seminar or viva. Always include the debate.” Select **Generate final marks**. The dashboard shows the AI’s own explanation above the verified selection rules. FYIMP builds the rules summary from validated groups and exclusions. Only the structured selections affect marks. The explanation is omitted if it fails the display checks. If AI asks a question, edit the instructions and retry. Each candidate component must have a saved mark for each student. **Review missing marks** returns to the relevant cells and preserves the prompt.

Best scores are compared as percentages. Ties prefer the earlier component in the displayed list. FYIMP divides the sum of selected scores by the sum of selected maxima, scales to 50 and rounds the final value up to a whole mark. Check the selected components in the results before downloading the Excel workbook. Green borders identify the scores used for each total out of 50. Changing the prompt or marks clears the previous result.
