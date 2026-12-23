import { Body, Controller, Get, HttpCode, HttpStatus, Post, Query, UseGuards } from '@nestjs/common'
import { AuthGuard } from '../../core/auth/guards/auth.guard'
import { RolesGuard } from '../../core/auth/guards/roles.guard'
import { Roles } from '../../core/auth/decorators/roles.decorator'
import { CurrentUser } from '../../core/auth/decorators/current-user.decorator'
import { AuthUser } from '../../core/auth/types'
import { RateLimitGuard } from '../../core/security/rate-limit.guard'
import { RateLimit } from '../../core/security/rate-limit.decorator'
import { PastRegistrationsService } from './past-registrations.service'

@Controller('api/past-registrations')
@UseGuards(AuthGuard, RolesGuard)
@Roles('student')
export class PastRegistrationsController {
  constructor(private readonly pastRegistrations: PastRegistrationsService) {}

  @Get('status')
  getStatus(@CurrentUser() user: AuthUser) {
    return this.pastRegistrations.getStatus(user)
  }

  @Get('blueprint')
  getBlueprint(@Query('semester') semester: string, @CurrentUser() user: AuthUser) {
    return this.pastRegistrations.getBlueprint(Number(semester), user)
  }

  @Post('submit')
  @UseGuards(RateLimitGuard)
  @RateLimit('registration')
  @HttpCode(HttpStatus.OK)
  submit(@Body() body: unknown, @CurrentUser() user: AuthUser) {
    return this.pastRegistrations.submit(body, user)
  }
}
