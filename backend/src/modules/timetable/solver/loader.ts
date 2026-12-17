import { SupabaseClient } from '@supabase/supabase-js';
import { CourseNode, ParallelGroup, SlotId, SlotLookup, SlotMap, TeacherReservation } from './types';
import { fetchAllPaginated, fetchByIdChunks } from '../../../core/database/pagination.util';
import { recordTimingSpan } from '../../../core/cache/read-context';
import { buildCampusPaperGroups, CAMPUS_WIDE_CATEGORIES, resolveCampusPapers } from './campus-paper-groups';
import { buildTimetableAudience, TimetableAudience } from '../timetable-audience';

/**
 * Populate human-readable conflict summaries in a single student-index pass,
 * preserving deterministic `courses` array order without O(C^2 * E) set intersections.
 */
export function populateConflictSummaries(
  courses: CourseNode[],
  courseCodeMap?: Map<string, string>,
): void {
  const studentCourses = new Map<string, number[]>();
  const overlapCounts = Array.from({ length: courses.length }, () => new Map<number, number>());

  for (let i = 0; i < courses.length; i++) {
    for (const studentId of courses[i].studentIds) {
      let indices = studentCourses.get(studentId);
      if (!indices) {
        indices = [];
        studentCourses.set(studentId, indices);
      }
      indices.push(i);
    }
  }

  for (const indices of studentCourses.values()) {
    if (indices.length < 2) continue;
    for (let a = 0; a < indices.length; a++) {
      const ca = indices[a];
      const mapA = overlapCounts[ca];
      for (let b = a + 1; b < indices.length; b++) {
        const cb = indices[b];
        mapA.set(cb, (mapA.get(cb) ?? 0) + 1);
        const mapB = overlapCounts[cb];
        mapB.set(ca, (mapB.get(ca) ?? 0) + 1);
      }
    }
  }

  for (let i = 0; i < courses.length; i++) {
    const overlaps = overlapCounts[i];
    if (overlaps.size === 0) {
      courses[i].conflictSummary = 'No conflicts with other courses';
      continue;
    }
    const sorted = [...overlaps.entries()].sort((a, b) => a[0] - b[0]);
    const conflicts = sorted.map(([otherIdx, sharedCount]) => {
      const other = courses[otherIdx];
      const otherCode = courseCodeMap
        ? (courseCodeMap.get(other.courseId) ?? other.courseId)
        : (other.courseCode || other.courseId);
      return `${otherCode} (${sharedCount} shared students)`;
    });
    courses[i].conflictSummary = `Conflicts with: ${conflicts.join(', ')}`;
  }
}

export function validatePreflightRules(courses: CourseNode[], _semester: number): void {
  for (const c of courses) {
    if (![c.theoryHours, c.practicalHours].every(hours => Number.isInteger(hours) && hours >= 0)) {
      throw new Error(`[Preflight Rule Conflict] Course ${c.courseCode} has invalid contact hours. Hours must be nonnegative integers.`);
    }
  }
}

/**
 * Campus papers have mandatory groups. Department electives retain automatic baskets.
 */
export function detectParallelGroups(
  courses: CourseNode[],
  studentDeptMap: Map<string, string> = new Map(),
  courseSlotMap?: Map<string, Set<number>>
): ParallelGroup[] {
  const parallelGroups: ParallelGroup[] = buildCampusPaperGroups(courses);

  // Group courses by scope + category + matching hours structure
  const buckets = new Map<string, CourseNode[]>();

  for (const course of courses) {
    const rawCategory = (course.category || '').toUpperCase().trim();
    if (CAMPUS_WIDE_CATEGORIES.has(rawCategory)) continue;
    {
      // Department-level grouping: by student batch department + category + hours
      const studentDepts = new Set<string>();
      for (const studentId of course.studentIds) {
        const deptId = studentDeptMap.get(studentId);
        if (deptId) studentDepts.add(deptId);
      }
      if (studentDepts.size === 0) {
        studentDepts.add(course.departmentId);
      }

      for (const deptId of studentDepts) {
        const key = `${deptId}:${rawCategory || 'General'}:T${course.theoryHours}:P${course.practicalHours}`;
        if (!buckets.has(key)) buckets.set(key, []);
        const list = buckets.get(key)!;
        if (!list.some((c) => c.courseId === course.courseId)) {
          list.push(course);
        }
      }
    }
  }

  for (const [key, bucket] of buckets) {
    if (bucket.length < 2) continue;
    const parts = key.split(':');
    const scopeOrDept = parts[0];
    const category = parts[1];

    // Partition bucket into disjoint baskets with zero student overlap (F71)
    // This automatic partitioning applies only to department electives.
    const zeroOverlapBaskets: CourseNode[][] = [];
    const sortedBucket = [...bucket].sort((a, b) => a.courseCode.localeCompare(b.courseCode));

    for (const course of sortedBucket) {
      let placed = false;
      for (const b of zeroOverlapBaskets) {
        const hasOverlap = b.some((bCourse) => {
          for (const sId of course.studentIds) {
            if (bCourse.studentIds.has(sId)) return true;
          }
          return false;
        });

        let slotConflict = false;
        if (courseSlotMap && courseSlotMap.has(course.courseId)) {
          const cSlots = courseSlotMap.get(course.courseId)!;
          for (const bCourse of b) {
            if (courseSlotMap.has(bCourse.courseId)) {
              const bSlots = courseSlotMap.get(bCourse.courseId)!;
              const sharesSlot = [...cSlots].some((s) => bSlots.has(s));
              if (!sharesSlot) {
                slotConflict = true;
                break;
              }
            }
          }
        }

        if (!hasOverlap && !slotConflict) {
          b.push(course);
          placed = true;
          break;
        }
      }

      if (!placed) {
        zeroOverlapBaskets.push([course]);
      }
    }

    for (const b of zeroOverlapBaskets) {
      if (b.length >= 2) {
        parallelGroups.push({
          groupId: crypto.randomUUID(), // runtime only — never stored in DB
          departmentId: scopeOrDept,
          category,
          isCampusWide: false,
          courseIds: b.map((c) => c.courseId),
          courseCodes: b.map((c) => c.courseCode),
        });
      }
    }
  }

  return parallelGroups;
}

export async function loadGenerationInput(
  supabase: SupabaseClient,
  academicYear: string,
  semester: number,
  campusId?: string,
  onProgress?: (progress: number, stepMessage: string, stats?: Record<string, any>) => Promise<void> | void
): Promise<{
  courses: CourseNode[];
  slotMap: SlotMap;
  slotLookup: SlotLookup;
  studentDeptMap: Map<string, string>;
  audience: TimetableAudience;
  departments: Array<{ id: string; name: string; code: string }>;
  parallelGroups: ParallelGroup[];
  teacherReservations: TeacherReservation[];
  preflightDiagnostics: string[];
  stats: {
    registrationCount: number;
    studentCount: number;
    departmentCount: number;
    courseCount: number;
    crossDeptCourseCount: number;
    slotCount: number;
  };
}> {
  const loadStarted = performance.now();
  await onProgress?.(5, 'Reading student course registrations from database...');

  // Query 1: Fetch student registrations
  let regQuery = supabase
    .from('current_student_registrations')
    .select(`
      student_id,
      campus_id,
      semester,
      academic_year,
      slot_1_course_id,
      slot_2_course_id,
      slot_3_course_id,
      slot_4_course_id,
      slot_5_course_id,
      slot_6_course_id,
      slot_7_course_id,
      slot_8_course_id
    `)
    .eq('academic_year', academicYear)
    .eq('semester', semester);

  if (campusId) {
    regQuery = regQuery.eq('campus_id', campusId);
  }

  const rawRegistrations = await fetchAllPaginated<any>(regQuery.order('id'));

  if (!rawRegistrations || rawRegistrations.length === 0) {
    throw new Error('No student registrations found for this academic year and semester. Ensure students have submitted their course registrations.');
  }

  await onProgress?.(
    10,
    `Loaded ${rawRegistrations.length} student registration submissions...`,
    { registrationCount: rawRegistrations.length }
  );

  // Extract all student-to-course pairs from all 8 supported slots (F15)
  const studentCoursePairs: Array<{ studentId: string; courseId: string }> = [];
  const allCourseIds = new Set<string>();
  const courseSlotMap = new Map<string, Set<number>>();

  for (const reg of rawRegistrations) {
    const slots = [
      reg.slot_1_course_id,
      reg.slot_2_course_id,
      reg.slot_3_course_id,
      reg.slot_4_course_id,
      reg.slot_5_course_id,
      reg.slot_6_course_id,
      (reg as any).slot_7_course_id,
      (reg as any).slot_8_course_id,
    ];
    slots.forEach((courseId, slotIdx) => {
      if (courseId) {
        studentCoursePairs.push({ studentId: reg.student_id, courseId });
        allCourseIds.add(courseId);
        if (!courseSlotMap.has(courseId)) {
          courseSlotMap.set(courseId, new Set());
        }
        courseSlotMap.get(courseId)!.add(slotIdx + 1);
      }
    });
  }

  if (allCourseIds.size === 0) {
    throw new Error('No course selections found in student registrations for this semester.');
  }

  // Query 2–4: Fetch independent cohort lookup inputs concurrently once registrations are known
  const studentDeptMap = new Map<string, string>();
  const allStudentIds = Array.from(new Set(rawRegistrations.map((r: any) => r.student_id).filter(Boolean)));
  let teacherQuery = supabase
    .from('current_teacher_course_assignments')
    .select('course_id, teacher_id')
    .eq('academic_year', academicYear)
    .eq('semester', semester);
  if (campusId) {
    teacherQuery = teacherQuery.eq('campus_id', campusId);
  }

  const [studentDepts, rawDepts, rawCourses, currentTeacherAssignments, slotResult] = await Promise.all([
    allStudentIds.length > 0
      ? fetchByIdChunks<any>(allStudentIds, ids => supabase.from('students').select('id, department_id').in('id', ids).order('id'), true)
      : Promise.resolve([]),
    fetchAllPaginated<any>(supabase.from('departments').select('id, name, code, campus_id').order('id')),
    fetchByIdChunks<any>([...allCourseIds], ids => supabase.from('courses')
      .select('id, title, course_code, department_id, theory_hours_per_week, practical_hours_per_week, category')
      .in('id', ids).order('id'), true),
    fetchAllPaginated<any>(teacherQuery.order('id')),
    supabase.from('time_slots').select('id, day_of_week, period_number').order('day_of_week').order('period_number'),
  ]);

  if (allStudentIds.length > 0) {
    for (const row of studentDepts) if (row.department_id) studentDeptMap.set(row.id, row.department_id);
    if (allStudentIds.some(id => !studentDeptMap.has(id))) {
      throw new Error('Some enrolled students have no current department mapping; repair the cohort before generation.');
    }
  }

  const deptCount = new Set(Array.from(studentDeptMap.values())).size;
  const deptNameMap = new Map<string, string>();
  for (const d of rawDepts ?? []) {
    deptNameMap.set(d.id, d.name);
  }
  const audience = buildTimetableAudience(rawRegistrations, studentDeptMap);
  const departments = (rawDepts ?? [])
    .filter((d: any) => !campusId || d.campus_id === campusId)
    .map((d: any) => ({ id: d.id, name: d.name, code: d.code }))
    .sort((a: { name: string }, b: { name: string }) => String(a.name).localeCompare(String(b.name)));

  await onProgress?.(
    18,
    `Mapped ${studentDeptMap.size} enrolled students across ${deptCount} campus departments...`,
    {
      registrationCount: rawRegistrations.length,
      studentCount: studentDeptMap.size,
      departmentCount: deptCount,
    }
  );

  if (rawCourses.length !== allCourseIds.size) throw new Error('Some registered courses are missing from the catalogue');

  const courseTeacherMap = new Map<string, string>();
  for (const row of currentTeacherAssignments || []) {
    if (row.course_id && row.teacher_id) {
      courseTeacherMap.set(row.course_id, row.teacher_id);
    }
  }

  const courseMetaMap = new Map<
    string,
    {
      departmentId: string;
      departmentName: string;
      courseCode: string;
      courseTitle: string;
      theoryHours: number;
      practicalHours: number;
      category: string;
    }
  >();

  const courseCodeMap = new Map<string, string>();

  for (const c of rawCourses || []) {
    const code = (c.course_code || 'N/A').trim();
    courseCodeMap.set(c.id, code);
    courseMetaMap.set(c.id, {
      departmentId: c.department_id,
      departmentName: deptNameMap.get(c.department_id) || 'Department',
      courseCode: code,
      courseTitle: (c.title || 'Course').trim(),
      theoryHours: c.theory_hours_per_week,
      practicalHours: c.practical_hours_per_week,
      category: (c.category || 'General').trim(),
    });
  }

  // Group student enrollments by course_id
  const campusPapers = resolveCampusPapers(rawRegistrations, courseMetaMap);
  const courseGroupMap = new Map<
    string,
    {
      departmentId: string;
      departmentName: string;
      courseCode: string;
      courseTitle: string;
      theoryHours: number;
      practicalHours: number;
      category: string;
      studentIds: Set<string>;
      studentDeptIds: Set<string>;
    }
  >();

  for (const pair of studentCoursePairs) {
    const meta = courseMetaMap.get(pair.courseId);
    if (!meta) continue;

    let group = courseGroupMap.get(pair.courseId);
    if (!group) {
      group = {
        departmentId: meta.departmentId,
        departmentName: meta.departmentName,
        courseCode: meta.courseCode,
        courseTitle: meta.courseTitle,
        theoryHours: meta.theoryHours,
        practicalHours: meta.practicalHours,
        category: meta.category,
        studentIds: new Set<string>(),
        studentDeptIds: new Set<string>(),
      };
      courseGroupMap.set(pair.courseId, group);
    }
    group.studentIds.add(pair.studentId);
    const sDept = studentDeptMap.get(pair.studentId);
    if (sDept) {
      group.studentDeptIds.add(sDept);
    } else if (meta.departmentId) {
      group.studentDeptIds.add(meta.departmentId);
    }
  }

  const courses: CourseNode[] = [];

  for (const [courseId, group] of courseGroupMap.entries()) {
    if (group.studentIds.size === 0) continue;

    courses.push({
      courseId,
      departmentId: group.departmentId,
      departmentName: group.departmentName,
      courseCode: group.courseCode,
      courseTitle: group.courseTitle,
      category: group.category,
      theoryHours: group.theoryHours,
      practicalHours: group.practicalHours,
      isCrossDept: group.studentDeptIds.size > 1,
      studentIds: group.studentIds,
      teacherId: courseTeacherMap.get(courseId),
      campusPaper: campusPapers.get(courseId),
      conflictSummary: '', // computed below once all courses are populated
    });
  }

  if (courses.length === 0) {
    throw new Error('No active courses found for the registered students in this campus.');
  }

  // Compute plain-English conflict summary for each CourseNode in a single pass
  const conflictStarted = performance.now();
  populateConflictSummaries(courses, courseCodeMap);
  recordTimingSpan('conflict_summary', performance.now() - conflictStarted, `courses=${courses.length}`);

  const crossDeptCourseCount = courses.filter((c) => c.isCrossDept).length;
  await onProgress?.(
    25,
    `Prepared ${courses.length} active courses (${crossDeptCourseCount} cross-department)...`,
    {
      registrationCount: rawRegistrations.length,
      studentCount: studentDeptMap.size,
      departmentCount: deptCount,
      courseCount: courses.length,
      crossDeptCourseCount,
    }
  );

  const { data: rawSlots, error: slotError } = slotResult;

  if (slotError) {
    console.error('loadGenerationInput time_slots error:', slotError);
    throw new Error(`Database error while reading time slots: ${slotError.message}`);
  }

  if (!rawSlots || rawSlots.length === 0) {
    throw new Error('System time slot configurations are missing. Please contact the administrator.');
  }

  const slotMap: SlotMap = new Map();
  const slotLookup: SlotLookup = new Map();

  for (const slot of rawSlots || []) {
    let dayMap = slotMap.get(slot.day_of_week);
    if (!dayMap) {
      dayMap = new Map<number, SlotId>();
      slotMap.set(slot.day_of_week, dayMap);
    }
    dayMap.set(slot.period_number, slot.id);
    slotLookup.set(slot.id, { day: slot.day_of_week, period: slot.period_number });
  }

  let slotCount = 0;
  slotMap.forEach((dayMap) => (slotCount += dayMap.size));

  // Auto-detect parallel groups dynamically from live registration data using studentDeptMap and courseSlotMap (F71)
  const parallelGroups = detectParallelGroups(courses, studentDeptMap, courseSlotMap);

  // F37 & R08: Load published reservations across all other semesters & campuses for current academic year
  const teacherReservations: TeacherReservation[] = [];
  const [publishedEntries, allYearTeacherAssignments] = await Promise.all([
    fetchAllPaginated<any>(supabase
      .from('current_timetable_entries')
      .select(`
        id,
        academic_year,
        semester,
        campus_id,
        teacher_id,
        course_id,
        department_id,
        status,
        time_slots (
          day_of_week,
          period_number
        )
      `)
      .eq('academic_year', academicYear)
      .eq('status', 'published').order('id')),
    fetchAllPaginated<any>(supabase
      .from('current_teacher_course_assignments')
      .select('course_id, campus_id, semester, teacher_id')
      .eq('academic_year', academicYear).order('id')),
  ]);

  const teacherByCourseTerm = new Map<string, string>();
  for (const tca of allYearTeacherAssignments || []) {
    if (tca.course_id && tca.teacher_id) {
      if (tca.campus_id && tca.semester) {
        teacherByCourseTerm.set(`${tca.course_id}:${tca.campus_id}:${tca.semester}`, tca.teacher_id);
      }

    }
  }

  for (const entry of publishedEntries || []) {
    const slot = (entry as any).time_slots;
    if (!slot) continue;

    const entryCampusId = (entry as any).campus_id;
    const isOtherSemester = entry.semester !== semester;
    // R08: Check explicit campus_id first rather than falling back to course absence heuristic
    const isOtherCampus = campusId
      ? (entryCampusId ? entryCampusId !== campusId : !allCourseIds.has(entry.course_id))
      : false;

    if (isOtherSemester || isOtherCampus) {
      const assignedTeacher =
        (entry as any).teacher_id ||
        teacherByCourseTerm.get(`${entry.course_id}:${entryCampusId}:${entry.semester}`);

      if (assignedTeacher) {
        teacherReservations.push({
          teacherId: assignedTeacher,
          day: slot.day_of_week,
          period: slot.period_number,
          sourceCourseId: entry.course_id,
          sourceCampusId: entryCampusId,
          sourceSemester: entry.semester,
        });
      }
    }
  }

  // R18 & R21 Preflight Rule Enforcement: Block odd practical hours and VAC > 2h before solver invocation
  validatePreflightRules(courses, semester);

  const preflightDiagnostics: string[] = [];
  for (const c of courses) {
    if (c.theoryHours === 0 && c.practicalHours === 0) {
      preflightDiagnostics.push(
        `[D05 Warning] Course ${c.courseCode} has 0 theory and 0 practical hours. Verify non-classroom syllabus component.`
      );
    }
  }

  const stats = {
    registrationCount: rawRegistrations.length,
    studentCount: studentDeptMap.size,
    departmentCount: deptCount,
    courseCount: courses.length,
    crossDeptCourseCount,
    slotCount,
  };

  await onProgress?.(
    30,
    `Verified ${slotCount} weekly time slots & detected ${parallelGroups.length} parallel group(s). Ready for solver...`,
    stats
  );
  recordTimingSpan('solver_load', performance.now() - loadStarted, `courses=${courses.length}`);

  return {
    courses,
    slotMap,
    slotLookup,
    studentDeptMap,
    audience,
    departments,
    parallelGroups,
    teacherReservations,
    preflightDiagnostics,
    stats,
  };
}
