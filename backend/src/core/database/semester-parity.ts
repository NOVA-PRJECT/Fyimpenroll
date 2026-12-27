import type { SemesterParity } from '@fyimp/contracts'
import type { SupabaseService } from './supabase.service'

/**
 * UI filter preference lookup only — never used for authentication or authorization.
 * Returns 'odd' if the campus has no row or if the semester_parity column has not been migrated yet.
 */
export async function readCampusSemesterParity(
  supabase: SupabaseService,
  campusId?: string | null,
): Promise<SemesterParity> {
  if (!campusId) return 'odd'
  try {
    const { data, error } = await supabase.admin
      .from('campus_settings')
      .select('semester_parity')
      .eq('campus_id', campusId)
      .maybeSingle()
    if (error || !data) return 'odd'
    return data.semester_parity === 'even' ? 'even' : 'odd'
  } catch {
    return 'odd'
  }
}
