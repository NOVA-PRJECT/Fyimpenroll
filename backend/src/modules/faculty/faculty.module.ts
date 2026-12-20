import { Module } from '@nestjs/common'
import { FacultyService } from './faculty.service'
import { FacultyController } from './faculty.controller'
import { AssessmentController } from './assessment.controller'
import { StudentModule } from '../student/student.module'
import { AuthCoreModule } from '../../core/auth/auth-core.module'

@Module({
  imports: [AuthCoreModule, StudentModule],
  controllers: [FacultyController, AssessmentController],
  providers: [FacultyService],
  exports: [FacultyService],
})
export class FacultyModule {}
