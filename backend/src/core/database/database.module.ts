import { Global, Module } from '@nestjs/common'
import { SupabaseService } from './supabase.service'
import { StorageCleanupService } from './storage-cleanup.service'

@Global()
@Module({
  providers: [SupabaseService, StorageCleanupService],
  exports: [SupabaseService, StorageCleanupService],
})
export class DatabaseModule {}
