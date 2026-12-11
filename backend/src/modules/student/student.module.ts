import { AccountPasswordService } from '../../core/security/account-password.service'
import { Module } from '@nestjs/common'
import { StudentService } from './student.service'
import { StudentController } from './student.controller'
import { AuthCoreModule } from '../../core/auth/auth-core.module'
import { StudentPortalService } from './student-portal.service'
import { ProfilePhotoService } from './profile-photo.service'
import { CampusAttendanceModule } from '../campus-attendance/campus-attendance.module'

@Module({
  imports: [AuthCoreModule, CampusAttendanceModule],
  controllers: [StudentController],
  providers: [AccountPasswordService, StudentService, StudentPortalService, ProfilePhotoService],
  exports: [StudentService, ProfilePhotoService],
})
export class StudentModule {}
