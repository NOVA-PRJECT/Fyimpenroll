-- Both tables are small. Fail promptly if another transaction holds a conflicting lock.
SET LOCAL lock_timeout = '1s';
SET LOCAL statement_timeout = '10s';

CREATE INDEX IF NOT EXISTS assessment_components_campus_id_idx
  ON public.assessment_components (campus_id);
CREATE INDEX IF NOT EXISTS assessment_marks_component_course_idx
  ON public.assessment_marks (component_id, course_id);
