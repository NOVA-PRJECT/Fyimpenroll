import { ChangePasswordSchema, UpdateRegisterNumberSchema } from '@fyimp/contracts'
import {
  BadRequestException,
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  HttpStatus,
  Post,
  Param,
  Query,
  Req,
  Res,
  UploadedFile,
  UseGuards,
  UseInterceptors,
} from '@nestjs/common'
import { FileInterceptor } from '@nestjs/platform-express'
import { Request, Response } from 'express'
import { StudentService } from './student.service'
import { StudentPortalService } from './student-portal.service'
import { ProfilePhotoService } from './profile-photo.service'
import { PROFILE_PHOTO_MAX_BYTES, type UploadedPhotoFile } from './profile-photo-eligibility'
import { AuthGuard } from '../../core/auth/guards/auth.guard'
import { RolesGuard } from '../../core/auth/guards/roles.guard'
import { Roles } from '../../core/auth/decorators/roles.decorator'
import { CurrentUser } from '../../core/auth/decorators/current-user.decorator'
import { AuthUser } from '../../core/auth/types'
import { RateLimitGuard } from '../../core/security/rate-limit.guard'
import { RateLimit } from '../../core/security/rate-limit.decorator'
import { z } from 'zod'

const { memoryStorage } = require('multer')

@Controller('api/student')
@UseGuards(AuthGuard, RolesGuard)
@Roles('student')
export class StudentController {
  constructor(
    private readonly studentService: StudentService,
    private readonly portal: StudentPortalService,
    private readonly profilePhoto: ProfilePhotoService,
  ) {}

  @Get('register-number')
  getRegisterNumberStatus(@CurrentUser() user: AuthUser) {
    return this.studentService.getRegisterNumberStatus(user)
  }

  @Post('register-number')
  @RateLimit('password_change')
  @UseGuards(RateLimitGuard)
  @HttpCode(HttpStatus.OK)
  async updateRegisterNumber(
    @Body() body: unknown,
    @CurrentUser() user: AuthUser,
    @Req() req: Request,
  ) {
    const parsed = UpdateRegisterNumberSchema.safeParse(body)
    if (!parsed.success) {
      throw new BadRequestException(parsed.error.issues[0].message)
    }
    const ip = req.ip || req.socket?.remoteAddress || 'unknown'
    return this.studentService.updateRegisterNumber(parsed.data.register_number, user, ip)
  }

  @Get('profile-photo')
  getProfilePhotoStatus(@CurrentUser() user: AuthUser) {
    return this.profilePhoto.getStatus(user)
  }

  @Post('profile-photo')
  @HttpCode(HttpStatus.OK)
  @UseInterceptors(
    FileInterceptor('photo', {
      storage: memoryStorage(),
      limits: { fileSize: PROFILE_PHOTO_MAX_BYTES },
    }),
  )
  uploadProfilePhoto(
    @CurrentUser() user: AuthUser,
    @UploadedFile() file: UploadedPhotoFile | undefined,
    @Req() req: Request,
  ) {
    const ip = req.ip || req.socket?.remoteAddress || 'unknown'
    return this.profilePhoto.uploadPhoto(user, file, ip)
  }

  @Delete('profile-photo')
  @HttpCode(HttpStatus.OK)
  removeProfilePhoto(@CurrentUser() user: AuthUser, @Req() req: Request) {
    const ip = req.ip || req.socket?.remoteAddress || 'unknown'
    return this.profilePhoto.removePhoto(user, ip)
  }

  @Get('overview')
  overview(@CurrentUser() user: AuthUser, @Query('semester') semester?: string) {
    return this.portal.overview(user, semester)
  }

  @Get('courses')
  courses(@CurrentUser() user: AuthUser, @Query('semester') semester?: string) {
    return this.portal.courses(user, semester)
  }

  @Get('courses/:id')
  course(@CurrentUser() user: AuthUser, @Param('id') id: string, @Query('semester') semester?: string) {
    return this.portal.course(user, id, semester)
  }

  @Get('attendance')
  attendance(@CurrentUser() user: AuthUser, @Query('semester') semester?: string) {
    return this.portal.attendance(user, semester)
  }

  @Get('timetable')
  timetable(@CurrentUser() user: AuthUser, @Query('semester') semester?: string) {
    return this.portal.timetable(user, semester)
  }

  @Get('dashboard-summary')
  async getDashboardSummary(@CurrentUser() user: AuthUser) {
    return this.studentService.getDashboardSummary(user)
  }

  @Post('change-password')
  @RateLimit('password_change')
  @UseGuards(RateLimitGuard)
  @HttpCode(HttpStatus.OK)
  async changePassword(
    @Body() body: unknown,
    @CurrentUser() user: AuthUser,
    @Res({ passthrough: true }) res: Response,
  ) {
    const parsed = ChangePasswordSchema.safeParse(body)
    if (!parsed.success) {
      throw new BadRequestException(parsed.error.issues[0].message)
    }

    const result = await this.studentService.changePassword(
      parsed.data.current_password,
      parsed.data.new_password,
      user,
    )

    if (!result.success) {
      return result
    }

    if (result.token) {
      res.cookie('auth_token', result.token, {
        httpOnly: true,
        secure: process.env.NODE_ENV === 'production',
        sameSite: 'lax',
        path: '/',
        maxAge: 3600 * 1000,
      })
    }

    if (result.refreshToken) {
      res.cookie('refresh_token', result.refreshToken, {
        httpOnly: true,
        secure: process.env.NODE_ENV === 'production',
        sameSite: 'lax',
        path: '/',
        maxAge: 60 * 60 * 24 * 7 * 1000,
      })
    }

    return { success: true, message: result.message }
  }
}
