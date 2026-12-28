import {
  BadRequestException,
  Body,
  Controller,
  Delete,
  Get,
  Param,
  Post,
  Put,
  Query,
  UseGuards,
} from '@nestjs/common'
import { HodService } from './hod.service'
import { AuthGuard } from '../../core/auth/guards/auth.guard'
import { RolesGuard } from '../../core/auth/guards/roles.guard'
import { Roles } from '../../core/auth/decorators/roles.decorator'
import { CurrentUser } from '../../core/auth/decorators/current-user.decorator'
import { AuthUser } from '../../core/auth/types'
import { z } from 'zod'
import { TeacherProvisioningSchema as CreateTeacherSchema, StudentProvisioningSchema as AddStudentSchema, BlueprintUpdateSchema as BlueprintSchema } from '@fyimp/contracts'

import { HOD_COURSE_CATEGORIES } from '@fyimp/contracts'

export const CoursePrerequisitesSchema = z.array(z.string().trim().min(1).max(500)).max(20)

const CreateCourseSchema = z.object({
  course_code: z.string().min(1, 'Course code is required').max(30),
  title: z.string().min(1, 'Course title is required').max(200),
  semester: z.coerce.number().int().min(1).max(10),
  credits: z.coerce.number().int().min(1).max(10),
  theory_hours_per_week: z.coerce.number().int().min(0).max(40).optional().default(0),
  practical_hours_per_week: z.coerce.number().int().min(0).max(40).optional().default(0),
  category: z.enum(HOD_COURSE_CATEGORIES, {
    error: () => ({ message: 'Category must be one of: DSS, DSC, DSE, VAC, SEC, MDC, MOOC, AEC, INT, FWD, RPH, CIP' })
  }),
  seat_limit: z.coerce.number().int().min(1).max(500).optional().default(60),
  enforce_min_enrollment: z.boolean().optional(),
  prerequisites: CoursePrerequisitesSchema.optional().default([]),
  department_id: z.string().uuid().optional(),
})

const UpdateCourseSchema = z.object({
  id: z.string().min(1, 'Course ID is required'),
  course_code: z.string().min(1, 'Course code is required').max(30),
  semester: z.coerce.number().int().min(1).max(10).optional(),
  title: z.string().min(1, 'Course title is required').max(200),
  credits: z.coerce.number().int().min(1).max(10),
  theory_hours_per_week: z.coerce.number().int().min(0).max(40).optional().default(0),
  practical_hours_per_week: z.coerce.number().int().min(0).max(40).optional().default(0),
  category: z.enum(HOD_COURSE_CATEGORIES, {
    error: () => ({ message: 'Category must be one of: DSS, DSC, DSE, VAC, SEC, MDC, MOOC, AEC, INT, FWD, RPH, CIP' })
  }),
  seat_limit: z.coerce.number().int().min(1).max(500).optional(),
  enforce_min_enrollment: z.boolean().optional(),
  prerequisites: CoursePrerequisitesSchema.optional(),
  department_id: z.string().uuid().optional(),
})

const UpdateStudentSchema = z.object({
  expected_semester: z.coerce.number().int().min(1).max(11),
  id: z.string().optional(),
  student_id: z.string().optional(),
  full_name: z.string().min(1, 'Full name is required').max(100),
  register_number: z.string().min(1, 'Register Number cannot be empty').optional(),
  current_semester: z.coerce.number().int().min(1).max(11),
}).refine(data => data.id || data.student_id, {
  message: 'Student ID is required',
}).transform(data => ({
  id: (data.id || data.student_id) as string,
  full_name: data.full_name,
  register_number: data.register_number?.trim(),
  current_semester: data.current_semester,
  expected_semester: data.expected_semester,
}))

@Controller('api/hod')
@UseGuards(AuthGuard, RolesGuard)
@Roles('hod')
export class HodController {
  constructor(private readonly hodService: HodService) {}

  // ──────────────── Catalog Readiness ────────────────
  @Get('catalog-readiness')
  async getCatalogReadiness(@CurrentUser() user: AuthUser) {
    return this.hodService.getCatalogReadiness(user)
  }

  // ──────────────── Blueprint ────────────────
  @Get('blueprint')
  async getBlueprint(@Query('semester') semester: string | undefined, @CurrentUser() user: AuthUser) {
    const sem = semester ? Number(semester) : 1
    const blueprint = await this.hodService.getBlueprint(isNaN(sem) ? 1 : sem, user)
    return blueprint || {}
  }

  @Put('blueprint')
  async updateBlueprintPut(@Body() body: unknown, @CurrentUser() user: AuthUser) {
    const parsed = BlueprintSchema.safeParse(body)
    if (!parsed.success) {
      throw new BadRequestException(parsed.error.issues[0].message)
    }
    return this.hodService.updateBlueprint(parsed.data as any, user)
  }

  @Post('blueprint')
  async updateBlueprintPost(@Body() body: unknown, @CurrentUser() user: AuthUser) {
    const parsed = BlueprintSchema.safeParse(body)
    if (!parsed.success) {
      throw new BadRequestException(parsed.error.issues[0].message)
    }
    return this.hodService.updateBlueprint(parsed.data as any, user)
  }

  // ──────────────── Courses ────────────────
  @Get('courses')
  async getCourses(
    @Query('semester') semester: string | undefined,
    @Query('own') own: string | undefined,
    @Query('max_semester') maxSemester: string | undefined,
    @CurrentUser() user: AuthUser,
    @Query('scope') scope?: string,
  ) {
    if (scope && scope !== 'global') throw new BadRequestException('Unsupported catalogue scope')
    const sem = semester ? Number(semester) : 1
    const maxSem = maxSemester ? Number(maxSemester) : undefined
    return this.hodService.getCourses(isNaN(sem) ? 1 : sem, user, own === 'true', maxSem, scope === 'global')
  }

  @Post('courses')
  async createCourse(@Body() body: unknown, @CurrentUser() user: AuthUser) {
    const parsed = CreateCourseSchema.safeParse(body)
    if (!parsed.success) {
      throw new BadRequestException(parsed.error.issues[0].message)
    }
    return this.hodService.createCourse(parsed.data, user)
  }

  @Put('courses')
  async updateCourse(@Body() body: unknown, @CurrentUser() user: AuthUser) {
    const parsed = UpdateCourseSchema.safeParse(body)
    if (!parsed.success) {
      throw new BadRequestException(parsed.error.issues[0].message)
    }
    return this.hodService.updateCourse(parsed.data.id, parsed.data, user)
  }

  @Delete('courses')
  async deleteCourse(@Body() body: { course_id: string }, @CurrentUser() user: AuthUser) {
    if (!body?.course_id) {
      throw new BadRequestException('Course ID is required')
    }
    return this.hodService.deleteCourse(body.course_id, user)
  }

  // ──────────────── Departments ────────────────
  @Get('departments')
  async getDepartments(@CurrentUser() user: AuthUser) {
    return this.hodService.getDepartments(user)
  }

  // ──────────────── Students ────────────────
  @Get('students')
  async getStudents(@Query('semester') semester: string | undefined, @CurrentUser() user: AuthUser) {
    return this.hodService.getStudents(semester ? Number(semester) : undefined, user)
  }

  @Post('students/add')
  async addStudent(@Body() body: unknown, @CurrentUser() user: AuthUser) {
    const parsed = AddStudentSchema.safeParse(body)
    if (!parsed.success) {
      throw new BadRequestException(parsed.error.issues[0].message)
    }
    return this.hodService.addStudent(parsed.data as any, user)
  }

  @Put('students/update')
  async updateStudent(@Body() body: unknown, @CurrentUser() user: AuthUser) {
    const parsed = UpdateStudentSchema.safeParse(body)
    if (!parsed.success) {
      throw new BadRequestException(parsed.error.issues[0].message)
    }
    return this.hodService.updateStudent(parsed.data as any, user)
  }

  @Delete('students/remove')
  async removeStudent(@Body() body: { student_id: string }, @CurrentUser() user: AuthUser) {
    if (!body?.student_id) {
      throw new BadRequestException('Student ID is required')
    }
    return this.hodService.removeStudent(body.student_id, user)
  }

  @Post('bulk-students')
  async bulkCreateStudents(
    @Body() body: { rows: any[]; batch_default_password?: string },
    @CurrentUser() user: AuthUser,
  ) {
    if (!Array.isArray(body?.rows) || body.rows.length === 0) {
      throw new BadRequestException('No student data provided')
    }
    if (body.rows.length > 100) {
      throw new BadRequestException('Bulk student creation is limited to a maximum of 100 students per batch')
    }
    const batchPassword = typeof body.batch_default_password === 'string' ? body.batch_default_password.trim() : ''
    if (!batchPassword || batchPassword.length > 256) {
      throw new BadRequestException('A temporary batch password (1–256 characters) is required')
    }
    return this.hodService.bulkCreateStudents(body.rows, batchPassword, user)
  }

  @Get('export-students-excel')
  async exportStudentsExcel(@Query('semester') semester: string | undefined, @CurrentUser() user: AuthUser) {
    return this.hodService.exportStudentsExcel(semester ? Number(semester) : undefined, user)
  }

  // ──────────────── Teachers ────────────────
  @Get('teachers')
  async getTeachers(@CurrentUser() user: AuthUser) {
    return this.hodService.getDepartmentTeachers(user)
  }

  @Post('teachers')
  async createTeacher(@Body() body: unknown, @CurrentUser() user: AuthUser) {
    const parsed = CreateTeacherSchema.safeParse(body)
    if (!parsed.success) {
      throw new BadRequestException(parsed.error.issues[0]?.message || 'Invalid payload')
    }
    return this.hodService.createDepartmentTeacher(parsed.data as any, user)
  }

  @Delete('teachers/:id')
  async deleteTeacher(@Param('id') id: string, @CurrentUser() user: AuthUser) {
    return this.hodService.deleteDepartmentTeacher(id, user)
  }
}
