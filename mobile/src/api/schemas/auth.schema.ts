import { z } from 'zod';

import { ROLE_VALUES } from '@fyimp/contracts';
export const UserRoleSchema = z.enum(ROLE_VALUES);

export const RegisterNumberStateSchema = z.object({
  value: z.string().nullable(),
  valid: z.boolean(),
  required: z.boolean(),
  department_code: z.string().nullable(),
  academic_year_joined: z.number().int().nullable(),
  expected_prefix: z.string().nullable(),
  format_hint: z.string(),
});

export const ProfilePhotoStateSchema = z.object({
  eligible: z.boolean(),
  required: z.boolean(),
  completed: z.boolean(),
  photoUrl: z.string().nullable().optional(),
  updatedAt: z.string().nullable().optional(),
});

export const PastRegistrationStateSchema = z.object({
  enabled: z.boolean(),
  required: z.boolean(),
  missing_semesters: z.array(z.number().int()),
  completed_semesters: z.array(z.number().int()).optional().default([]),
});

export const PastRegCourseOptionSchema = z.object({
  id: z.string(),
  course_code: z.string(),
  title: z.string(),
  credits: z.number(),
  category: z.string(),
  department_name: z.string(),
});

export const PastRegSlotSchema = z.object({
  slot: z.number().int(),
  name: z.string(),
  rule: z.string(),
  target: z.string(),
  required: z.boolean(),
  courses: z.array(PastRegCourseOptionSchema),
});

export const PastRegPathwaySchema = z.object({
  id: z.string(),
  name: z.string(),
  slots: z.array(PastRegSlotSchema),
});

export const PastRegBlueprintSchema = z.object({
  semester: z.number().int(),
  department_name: z.string(),
  campus_name: z.string(),
  current_semester: z.number().int(),
  joining_year: z.number().int().nullable(),
  register_number: z.string(),
  pathways: z.array(PastRegPathwaySchema),
  missing_semesters: z.array(z.number().int()),
});

export const ProfileResponseSchema = z.object({
  role: UserRoleSchema,
  semester_parity: z.enum(['odd', 'even']).nullable().optional(),
  must_change_password: z.boolean().optional(),
  profile_photo: ProfilePhotoStateSchema.optional(),
  register_number: RegisterNumberStateSchema.optional(),
  past_registration: PastRegistrationStateSchema.optional(),
  profile: z.object({
    id: z.string().optional(),
    full_name: z.string().nullable().optional(),
    register_number: z.string().nullable().optional(),
    academic_year_joined: z.number().int().nullable().optional(),
    current_semester: z.number().nullable().optional(),
    department_id: z.string().nullable().optional(),
    campus_id: z.string().nullable().optional(),
    departments: z
      .object({
        name: z.string().optional(),
        code: z.string().optional(),
      })
      .nullable()
      .optional(),
    campuses: z
      .object({
        name: z.string().optional(),
      })
      .nullable()
      .optional(),
  }),
});

export type RegisterNumberState = z.infer<typeof RegisterNumberStateSchema>;
export type ProfilePhotoState = z.infer<typeof ProfilePhotoStateSchema>;
export type PastRegistrationState = z.infer<typeof PastRegistrationStateSchema>;
export type PastRegBlueprint = z.infer<typeof PastRegBlueprintSchema>;
export type PastRegPathway = z.infer<typeof PastRegPathwaySchema>;
export type PastRegSlot = z.infer<typeof PastRegSlotSchema>;
export type ProfileResponse = z.infer<typeof ProfileResponseSchema>;
