import { z } from 'zod';

export const DirectorSettingsResponseSchema = z.object({
  directorName: z.string().nullable().optional(),
  campusId: z.string().nullable().optional(),
  campusName: z.string().optional().default('Campus'),
  setup_status: z.enum(['ready', 'incomplete_geofence', 'incomplete_registration_window', 'uninitialized']).optional(),
  is_ready: z.boolean().optional(),
  settings: z
    .object({
      deadline: z.string().nullable().optional(),
      min_credits: z.number().nullable().optional(),
      max_credits: z.number().nullable().optional(),
      academic_year: z.number().or(z.string()).nullable().optional(),
      semester_parity: z.enum(['odd', 'even']).nullable().optional(),
      term_version: z.number().nullable().optional(),
    })
    .nullable()
    .optional(),
});

export const DirectorAttendanceSettingsResponseSchema = z.object({
  campus_name: z.string().optional().default('Campus'),
  setup_error: z.string().nullable().optional(),
  settings: z.object({
    center_latitude: z.number().nullable(),
    center_longitude: z.number().nullable(),
    radius_meters: z.number(),
    morning_cutoff_time: z.string(),
    midday_split_time: z.string(),
    evening_cutoff_time: z.string(),
    day_end_time: z.string(),
  }),
});

export const DirectorTimetableEntrySchema = z.object({
  id: z.string(),
  day: z.number().nullable().optional(),
  period: z.number().nullable().optional(),
  slotId: z.string().nullable().optional(),
  departmentId: z.string().nullable().optional(),
  teacherId: z.string().nullable().optional(),
  courseId: z.string().nullable().optional(),
  courseCode: z.string().nullable().optional(),
  courseName: z.string().nullable().optional(),
  category: z.string().nullable().optional(),
  credits: z.number().or(z.string()).nullable().optional(),
  isLabBlock: z.boolean().optional().default(false),
  sessionType: z.string().nullable().optional(),
  status: z.string().nullable().optional(),
});

export const DirectorTimetableResponseSchema = z.object({
  academicYear: z.number().or(z.string()).optional(),
  semester: z.number().optional(),
  schedulingStatus: z.string().optional(),
  departments: z
    .array(
      z.object({
        id: z.string(),
        name: z.string(),
        code: z.string().nullable().optional(),
      })
    )
    .optional()
    .default([]),
  entries: z.array(DirectorTimetableEntrySchema).optional().default([]),
  conflicts: z.array(z.any()).optional().default([]),
});

export type DirectorSettingsResponse = z.infer<typeof DirectorSettingsResponseSchema>;
export type DirectorAttendanceSettingsResponse = z.infer<typeof DirectorAttendanceSettingsResponseSchema>;
export type DirectorTimetableResponse = z.infer<typeof DirectorTimetableResponseSchema>;
