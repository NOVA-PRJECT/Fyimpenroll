import { SupabaseClient } from '@supabase/supabase-js';
import { fetchAllPaginated, fetchByIdChunks } from '../../core/database/pagination.util';

const SLOT_FIELDS = Array.from({ length: 8 }, (_, i) => `slot_${i + 1}_course_id`);

export interface TimetableAudience {
  courseDepartments: Map<string, string[]>;
  departmentCounts: Map<string, number>;
}

/** Derive per-course enrolled department IDs and per-department headcounts from loaded registrations. */
export function buildTimetableAudience(
  registrations: Array<Record<string, any>>,
  studentDepartments: Map<string, string>,
): TimetableAudience {
  const courseDepartments = new Map<string, Set<string>>();
  const departmentStudents = new Map<string, Set<string>>();
  for (const registration of registrations) {
    const departmentId = studentDepartments.get(registration.student_id);
    if (!departmentId || !registration.student_id) throw new Error('A registered student has no department mapping.');
    let deptSet = departmentStudents.get(departmentId);
    if (!deptSet) {
      deptSet = new Set<string>();
      departmentStudents.set(departmentId, deptSet);
    }
    deptSet.add(registration.student_id);
    for (const field of SLOT_FIELDS) {
      const courseId = registration[field];
      if (!courseId) continue;
      let departments = courseDepartments.get(courseId);
      if (!departments) {
        departments = new Set<string>();
        courseDepartments.set(courseId, departments);
      }
      departments.add(departmentId);
    }
  }
  // Only aggregated audience metadata leaves this helper; student IDs stay private.
  return {
    courseDepartments: new Map([...courseDepartments].map(([course, departments]) => [course, [...departments].sort()])),
    departmentCounts: new Map([...departmentStudents].map(([department, students]) => [department, students.size])),
  };
}

/** Course ownership is distinct from the home departments of enrolled students. */
export async function loadTimetableAudience(db: SupabaseClient, campusId: string, academicYear: number, semester: number): Promise<TimetableAudience> {
  const registrations = await fetchAllPaginated<any>(db.from('current_student_registrations')
    .select(`student_id,${SLOT_FIELDS.join(',')}`)
    .eq('campus_id', campusId).eq('academic_year', academicYear).eq('semester', semester).order('id'));
  // Resolve by IDs rather than embedding: legacy databases may have duplicate
  // student foreign keys that make PostgREST's relationship choice ambiguous.
  const students = await fetchByIdChunks<{ id: string; department_id: string }>(
    registrations.map(registration => registration.student_id), ids => db.from('students')
      .select('id,department_id').in('id', ids).order('id'), true);
  const studentDepartments = new Map(students.map(student => [student.id, student.department_id]));
  return buildTimetableAudience(registrations, studentDepartments);
}

export function belongsToCohort(entry: { category?: string; enrolledDepartmentIds?: string[] }, departmentId: string) {
  return !!entry.enrolledDepartmentIds?.includes(departmentId);
}
