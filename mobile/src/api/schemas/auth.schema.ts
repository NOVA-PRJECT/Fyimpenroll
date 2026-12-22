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

export const ProfileResponseSchema = z.object({
  role: UserRoleSchema,
  must_change_password: z.boolean().optional(),
  register_number: RegisterNumberStateSchema.optional(),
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
export type ProfileResponse = z.infer<typeof ProfileResponseSchema>;
