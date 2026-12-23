import { Module } from '@nestjs/common'
import { DatabaseModule } from '../../core/database/database.module'
import { SecurityModule } from '../../core/security/security.module'
import { PastRegistrationsController } from './past-registrations.controller'
import { PastRegistrationsService } from './past-registrations.service'

@Module({
  imports: [DatabaseModule, SecurityModule],
  controllers: [PastRegistrationsController],
  providers: [PastRegistrationsService],
  exports: [PastRegistrationsService],
})
export class PastRegistrationsModule {}
