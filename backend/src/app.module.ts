import { Module } from '@nestjs/common'
import { join } from 'node:path'
import { DataCacheModule } from './core/cache/data-cache.module'
import { ConfigModule } from '@nestjs/config'
import { validateBackendEnv } from './core/config/env.schema'
import { DatabaseModule } from './core/database/database.module'
import { LoggingModule } from './core/logging/logging.module'
import { SecurityModule } from './core/security/security.module'
import { AuthModule } from './modules/auth/auth.module'
import { AdminModule } from './modules/admin/admin.module'
import { HodModule } from './modules/hod/hod.module'
import { FacultyModule } from './modules/faculty/faculty.module'
import { StudentModule } from './modules/student/student.module'
import { RegistrationsModule } from './modules/registrations/registrations.module'
import { DirectorModule } from './modules/director/director.module'
import { TimetableModule } from './modules/timetable/timetable.module'
import { ConsentModule } from './modules/consent/consent.module'
import { AssignmentsModule } from './modules/assignments/assignments.module'
import { PeriodAttendanceModule } from './modules/period-attendance/period-attendance.module'
import { CampusAttendanceModule } from './modules/campus-attendance/campus-attendance.module'
import { CreditLedgerModule } from './modules/credit-ledger/credit-ledger.module'
import { AllocationModule } from './modules/allocation/allocation.module'
import { PastRegistrationsModule } from './modules/past-registrations/past-registrations.module'
import { HealthController } from './modules/health/health.controller'
import { ReviewWorker } from './core/jobs/review-worker'

@Module({
  imports: [
    ConfigModule.forRoot({
      isGlobal: true,
      envFilePath: join(__dirname, '..', '.env'),
      validate: validateBackendEnv,
    }),
    DatabaseModule,
    DataCacheModule,
    LoggingModule,
    SecurityModule,
    AuthModule,
    AdminModule,
    HodModule,
    FacultyModule,
    StudentModule,
    RegistrationsModule,
    DirectorModule,
    TimetableModule,
    ConsentModule,
    AssignmentsModule,
    PeriodAttendanceModule,
    CampusAttendanceModule,
    CreditLedgerModule,
    AllocationModule,
    PastRegistrationsModule,
  ],
  controllers: [HealthController],
  providers: [ReviewWorker],
})
export class AppModule {}
