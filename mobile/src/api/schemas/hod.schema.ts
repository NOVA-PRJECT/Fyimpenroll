import { z } from 'zod';

export const CatalogReadinessSchema = z.object({
  department_id: z.string().optional(),
  summary: z.object({
    total_semesters: z.number(),
    ready: z.number(),
    partial: z.number(),
    missing: z.number(),
    advisory_warning_count: z.number().optional().default(0),
  }),
  semesters: z.array(
    z.object({
      semester: z.number(),
      status: z.enum(['ready', 'partial', 'missing']),
      has_blueprint: z.boolean(),
      course_count: z.number(),
      min_credits: z.number().nullable().optional(),
      max_credits: z.number().nullable().optional(),
      pathway_count: z.number().optional().default(0),
      missing_elements: z.array(z.string()).optional().default([]),
    })
  ),
  advisory_warnings: z
    .array(
      z.object({
        type: z.string().optional(),
        semester: z.number().optional(),
        course_code: z.string().optional(),
        message: z.string(),
      })
    )
    .optional()
    .default([]),
});

export const HodCourseSchema = z.object({
  id: z.string(),
  course_code: z.string(),
  title: z.string(),
  department_id: z.string().nullable().optional(),
  department_name: z.string().optional().default(''),
  department_code: z.string().optional().default(''),
  semester: z.number(),
  credits: z.number().or(z.string()).transform(v => Number(v) || 0),
  category: z.string(),
  theory_hours_per_week: z.number().nullable().optional().default(0),
  practical_hours_per_week: z.number().nullable().optional().default(0),
  seat_limit: z.number().nullable().optional().default(60),
  enforce_min_enrollment: z.boolean().nullable().optional().default(false),
  prerequisites: z.array(z.string()).nullable().optional().default([]),
  is_own_campus: z.boolean().optional(),
  is_own_dept: z.boolean().optional(),
});

export const DeptPeriodSlotSchema = z.object({
  id: z.string(),
  course_id: z.string(),
  course_code: z.string().nullable().optional(),
  course_title: z.string().nullable().optional(),
  semester: z.number().nullable().optional(),
  session_type: z.string().nullable().optional(),
  is_lab_block: z.boolean().optional().default(false),
  day_of_week: z.number().nullable().optional(),
  period_number: z.number().nullable().optional(),
  start_time: z.string().nullable().optional(),
  end_time: z.string().nullable().optional(),
  attendance_date: z.string().optional(),
  is_marked: z.boolean().optional().default(false),
  present_count: z.number().optional().default(0),
  absent_count: z.number().optional().default(0),
});

export const DeptSlotRosterSchema = z.object({
  slot: z.object({
    id: z.string(),
    course_code: z.string().nullable().optional(),
    course_title: z.string().nullable().optional(),
    period_number: z.number().nullable().optional(),
    start_time: z.string().nullable().optional(),
    end_time: z.string().nullable().optional(),
  }),
  attendance_date: z.string(),
  summary: z.object({
    total_enrolled: z.number(),
    present_count: z.number(),
    absent_count: z.number(),
    unmarked_count: z.number(),
    is_marked: z.boolean(),
  }),
  students: z.array(
    z.object({
      id: z.string(),
      full_name: z.string(),
      register_number: z.string().nullable().optional(),
      status: z.string().nullable().optional(),
    })
  ),
});

export const RegistrationDefaultersSchema = z.object({
  academic_year: z.number().or(z.string()).nullable().optional(),
  total_students: z.number(),
  submitted_count: z.number(),
  students: z.array(
    z.object({
      id: z.string(),
      full_name: z.string(),
      current_semester: z.number(),
      submitted: z.boolean(),
    })
  ),
});

export type CatalogReadiness = z.infer<typeof CatalogReadinessSchema>;
export type HodCourse = z.infer<typeof HodCourseSchema>;
export type DeptPeriodSlot = z.infer<typeof DeptPeriodSlotSchema>;
export type DeptSlotRoster = z.infer<typeof DeptSlotRosterSchema>;
export type RegistrationDefaulters = z.infer<typeof RegistrationDefaultersSchema>;
