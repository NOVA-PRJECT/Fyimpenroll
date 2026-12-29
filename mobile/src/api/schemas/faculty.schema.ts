import { z } from 'zod';

export const FacultyCourseSchema = z.object({
  id: z.string(),
  course_code: z.string(),
  title: z.string(),
  semester: z.number().int(),
  department_id: z.string().nullable().optional(),
  credits: z.number().or(z.string()).transform(v => Number(v) || 0).optional().default(0),
  category: z.string().optional().default(''),
  delivery_id: z.string().optional(),
  campus_id: z.string().nullable().optional(),
  academic_year: z.number().nullable().optional(),
  enrolled_count: z.number().optional().default(0),
});

export const FacultyCoursesResponseSchema = z.object({
  teacherName: z.string().optional().default(''),
  role: z.string().optional(),
  departments: z.array(z.object({ id: z.string(), name: z.string(), code: z.string().optional() })).optional().default([]),
  courses: z.array(FacultyCourseSchema).optional().default([]),
  isIndividualTeacher: z.boolean().optional(),
});

export const RosterStudentSchema = z.object({
  id: z.string(),
  full_name: z.string(),
  register_number: z.string().nullable().optional(),
  department: z.string().optional().default('Unknown'),
  department_code: z.string().optional().default(''),
  pathway: z.string().nullable().optional(),
});

export const ClassRosterResponseSchema = z.object({
  course: z.object({
    id: z.string(),
    title: z.string(),
    course_code: z.string(),
    semester: z.number().optional(),
  }),
  total_students: z.number(),
  department_breakdown: z.record(z.string(), z.number()).optional().default({}),
  students: z.array(RosterStudentSchema),
});

export const AssessmentComponentSchema = z.object({
  id: z.string(),
  name: z.string(),
  type: z.string(),
  maximum_marks: z.number().or(z.string()).transform(v => Number(v) || 0),
  revision: z.number().int().nonnegative(),
});

export const AssessmentMarkSchema = z.object({
  component_id: z.string(),
  student_id: z.string(),
  marks_obtained: z.number().or(z.string()).nullable().transform(v => (v == null ? null : Number(v))),
});

export const AssessmentStudentSchema = z.object({
  id: z.string(),
  full_name: z.string(),
  register_number: z.string().nullable().optional(),
  department: z.string().optional().default(''),
  department_code: z.string().optional().default(''),
  photoUrl: z.string().nullable().optional(),
});

export const AssessmentSnapshotSchema = z.object({
  teacherId: z.string(),
  aiEnabled: z.boolean().optional().default(false),
  components: z.array(AssessmentComponentSchema),
  marks: z.array(AssessmentMarkSchema),
  students: z.array(AssessmentStudentSchema),
});

export const AssessmentAiResponseSchema = z.object({
  results: z.array(
    z.object({
      student_id: z.string().optional(),
      name: z.string().optional(),
      register_number: z.string().nullable().optional(),
      total: z.number().or(z.string()).optional(),
      breakdown: z.record(z.string(), z.any()).optional(),
    }).passthrough()
  ).optional().default([]),
  explanation: z.string().optional().default(''),
  aiExplanation: z.string().optional().default(''),
  columns: z.array(z.object({ id: z.string(), name: z.string() })).optional().default([]),
});

export type FacultyCourse = z.infer<typeof FacultyCourseSchema>;
export type FacultyCoursesResponse = z.infer<typeof FacultyCoursesResponseSchema>;
export type ClassRosterResponse = z.infer<typeof ClassRosterResponseSchema>;
export type AssessmentComponent = z.infer<typeof AssessmentComponentSchema>;
export type AssessmentMark = z.infer<typeof AssessmentMarkSchema>;
export type AssessmentStudent = z.infer<typeof AssessmentStudentSchema>;
export type AssessmentSnapshot = z.infer<typeof AssessmentSnapshotSchema>;
export type AssessmentAiResponse = z.infer<typeof AssessmentAiResponseSchema>;
