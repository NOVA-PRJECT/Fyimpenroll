import { AcademicYear, CohortRequestSchema, Uuid } from '@fyimp/contracts'
import {
  Body,
  BadRequestException,
  HttpCode,
  Controller,
  Delete,
  Get,
  Param,
  Post,
  Query,
  UseGuards,
} from '@nestjs/common'
import { AllocationService } from './allocation.service'
import { AuthGuard } from '../../core/auth/guards/auth.guard'
import { RolesGuard } from '../../core/auth/guards/roles.guard'
import { Roles } from '../../core/auth/decorators/roles.decorator'
import { CurrentUser } from '../../core/auth/decorators/current-user.decorator'
import { AuthUser } from '../../core/auth/types'

@Controller('api/allocation')
@UseGuards(AuthGuard, RolesGuard)
export class AllocationController {
  constructor(private readonly allocationService: AllocationService) {}

  @Delete('runs/:runId/cancel')
  @Roles('campus_director')
  cancel(@Param('runId') runId: string, @CurrentUser() user: AuthUser) {
    if (!Uuid.safeParse(runId).success) throw new BadRequestException('Invalid run ID')
    return this.allocationService.cancelAllocation(runId, user)
  }

  // ──────────────── Campus Director: Run Allocation ────────────────
  @Post('run')
  @HttpCode(202)
  @Roles('campus_director')
  async runAllocation(
    @Body() body: { academicYear: number | string; semester: number },
    @CurrentUser() user: AuthUser,
  ) {
    const parsed = CohortRequestSchema.safeParse(body)
    if (!parsed.success) throw new BadRequestException(parsed.error.issues[0].message)
    return this.allocationService.queueAllocation(parsed.data, user)
  }

  // ──────────────── Status Polling (Director & HOD) ────────────────
  @Get('status')
  @Roles('campus_director', 'hod')
  async getRunStatus(
    @Query('academicYear') academicYear: string,
    @Query('semester') semester: string,
    @CurrentUser() user: AuthUser,
  ) {
    const sem = semester ? Number(semester) : 1
    const parsedYear = AcademicYear.safeParse(academicYear)
    if (!parsedYear.success) throw new BadRequestException(parsedYear.error.issues[0].message)
    return this.allocationService.getRunStatus(parsedYear.data, isNaN(sem) ? 1 : sem, user)
  }

  // ──────────────── Clear Stale Failed Run ────────────────
  @Delete('runs/:runId')
  @Roles('campus_director')
  async clearFailedRun(
    @Param('runId') runId: string,
    @CurrentUser() user: AuthUser,
  ) {
    return this.allocationService.clearFailedRun(runId, user)
  }

  // ──────────────── HOD: Unresolved Students ────────────────
  @Get('unresolved')
  @Roles('hod')
  async getUnresolvedStudents(
    @Query('semesterId') semesterId: string,
    @CurrentUser() user: AuthUser,
  ) {
    return this.allocationService.getUnresolvedStudents(semesterId, user)
  }

  // ──────────────── HOD: Remaining Seats ────────────────
  @Get('remaining-seats')
  @Roles('hod')
  async getRemainingSeats(
    @Query('semesterId') semesterId: string,
    @CurrentUser() user: AuthUser,
    @Query('student_id') studentId?: string,
    @Query('slot_key') slotKey?: string,
  ) {
    return this.allocationService.getRemainingSeats(semesterId, user, studentId, slotKey)
  }

  // ──────────────── Manual Allocation (HOD / Assigned Class Teacher) ────────────────
  @Post('manual-allocate')
  @Roles('hod', 'teacher', 'superadmin')
  async manualAllocate(
    @Body() body: { student_id: string; slot_key: string; course_id: string },
    @CurrentUser() user: AuthUser,
  ) {
    return this.allocationService.manualAllocate(body, user)
  }
}
