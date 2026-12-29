import { z } from 'zod';

export const RegistrationCourseSchema = z.object({
  id: z.string(),
  course_code: z.string(),
  title: z.string(),
  department_id: z.string().nullable().optional(),
  department_name: z.string().nullable().optional(),
  semester: z.number().optional(),
  credits: z.number().or(z.string()).transform(v => Number(v) || 0),
  category: z.string().optional().default(''),
  seat_limit: z.number().nullable().optional(),
  remaining_seats: z.number().optional(),
  prerequisites: z.array(z.string()).nullable().optional().default([]),
});

export const RegistrationSlotSchema = z.object({
  slot: z.number().int(),
  rule: z.string(),
  name: z.string().optional().default(''),
  course: RegistrationCourseSchema.optional(),
  options: z.array(RegistrationCourseSchema).optional().default([]),
});

export const RegistrationPathwaySchema = z.object({
  id: z.string(),
  name: z.string(),
  description: z.string().nullable().optional(),
  slots: z.array(z.any()).optional(),
});

export const PreferenceEntrySchema = z.object({
  course_id: z.string(),
  rank: z.number().int(),
});

export const RegistrationBlueprintSchema = z.object({
  success: z.boolean().optional(),
  windowOpen: z.boolean().optional().default(false),
  deadline: z.string().nullable().optional(),
  academicYear: z.number().or(z.string()).nullable().optional(),
  minCredits: z.number().optional().default(20),
  maxCredits: z.number().optional().default(24),
  totalCredits: z.number().nullable().optional(),
  pathways: z.array(RegistrationPathwaySchema).optional().default([]),
  selectedPathwayId: z.string().nullable().optional(),
  slots: z.array(RegistrationSlotSchema).optional().default([]),
  existingPreferences: z.record(z.string(), z.array(PreferenceEntrySchema)).optional().default({}),
  allocatedCourses: z.record(z.string(), RegistrationCourseSchema).optional().default({}),
  allocationCompleted: z.boolean().optional().default(false),
  allocationCompletedAt: z.string().nullable().optional(),
  availableSeats: z.record(z.string(), z.number()).optional().default({}),
  slotChangesRemaining: z.number().optional().default(0),
  slotChangesNextReset: z.string().nullable().optional(),
  submittedAt: z.string().nullable().optional(),
  existingSlots: z.record(z.string(), z.string().nullable()).nullable().optional(),
  student: z
    .object({
      id: z.string(),
      full_name: z.string().optional().default(''),
      current_semester: z.number().int(),
    })
    .optional(),
});

export const PathwaySlotsResponseSchema = z.object({
  success: z.boolean().optional(),
  data: z.object({
    pathway_id: z.string(),
    pathway_name: z.string().optional(),
    slots: z.array(RegistrationSlotSchema),
  }),
});

export const AvailableSeatsResponseSchema = z.object({
  success: z.boolean().optional(),
  isFixed: z.boolean().optional().default(false),
  message: z.string().optional(),
  courses: z.array(RegistrationCourseSchema).optional().default([]),
});

export type RegistrationCourse = z.infer<typeof RegistrationCourseSchema>;
export type RegistrationSlot = z.infer<typeof RegistrationSlotSchema>;
export type RegistrationPathway = z.infer<typeof RegistrationPathwaySchema>;
export type PreferenceEntry = z.infer<typeof PreferenceEntrySchema>;
export type RegistrationBlueprint = z.infer<typeof RegistrationBlueprintSchema>;
export type AvailableSeatsResponse = z.infer<typeof AvailableSeatsResponseSchema>;
