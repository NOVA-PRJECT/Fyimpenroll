import { InternalServerErrorException, Logger } from '@nestjs/common'
import { parseSemesterParity, type SemesterParity } from '@fyimp/contracts'
import type { SupabaseService } from './supabase.service'
import { formatSafeError } from '../logging/safe-error'

const logger = new Logger('SemesterParity')

/**
 * Validated campus semester parity lookup.
 * Returns null only when campusId is missing or the campus has no campus_settings row yet.
 * Propagates database read failures and unexpected values instead of silently defaulting to 'odd'.
 */
export async function readCampusSemesterParity(
  supabase: SupabaseService,
  campusId?: string | null,
): Promise<SemesterParity | null> {
  if (!campusId) return null
  try {
    const { data, error } = await supabase.admin
      .from('campus_settings')
      .select('semester_parity')
      .eq('campus_id', campusId)
      .maybeSingle()
    if (error) {
      logger.error(`Failed to read semester_parity: ${formatSafeError(error)}`)
      throw new InternalServerErrorException('Unable to load campus semester parity')
    }
    if (!data) return null
    const parsed = parseSemesterParity(data.semester_parity)
    if (!parsed) {
      logger.error('Invalid semester_parity value encountered in campus_settings')
      throw new InternalServerErrorException('Unable to verify campus semester parity')
    }
    return parsed
  } catch (err) {
    if (err instanceof InternalServerErrorException) throw err
    logger.error(`Unexpected error reading semester_parity: ${formatSafeError(err)}`)
    throw new InternalServerErrorException('Unable to load campus semester parity')
  }
}
