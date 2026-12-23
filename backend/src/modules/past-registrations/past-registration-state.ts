import { InternalServerErrorException } from '@nestjs/common'
import { getBlueprintPathways } from '../../core/utils/slotRules'

export interface PastRegistrationState {
  enabled: boolean
  required: boolean
  missing_semesters: number[]
  completed_semesters: number[]
}

/**
 * Enabled by default so students missing blueprint-backed previous semesters
 * complete their historical records once. Set PAST_REGISTRATIONS_ENABLED=false
 * to pause collection immediately.
 */
export function isPastRegistrationsEnabled(env: NodeJS.ProcessEnv = process.env): boolean {
  return env.PAST_REGISTRATIONS_ENABLED !== 'false'
}

export function disabledPastRegistrationState(): PastRegistrationState {
  return {
    enabled: false,
    required: false,
    missing_semesters: [],
    completed_semesters: [],
  }
}

export async function resolvePastRegistrationState(
  db: any,
  input: {
    role?: string | null
    userId: string
    departmentId?: string | null
    currentSemester?: number | null
    enabled?: boolean
  },
): Promise<PastRegistrationState> {
  const enabled = input.enabled ?? isPastRegistrationsEnabled()
  if (!enabled || input.role !== 'student' || !input.departmentId || !input.currentSemester || input.currentSemester < 2 || input.currentSemester > 10) {
    return { enabled, required: false, missing_semesters: [], completed_semesters: [] }
  }

  const candidates: number[] = []
  for (let sem = 1; sem < input.currentSemester; sem++) {
    candidates.push(sem)
  }

  const [regsRes, blueprintsRes] = await Promise.all([
    db.from('student_registrations')
      .select('semester')
      .eq('student_id', input.userId)
      .in('semester', candidates),
    db.from('semester_blueprints')
      .select('semester, pathways')
      .eq('department_id', input.departmentId)
      .in('semester', candidates),
  ])

  if (regsRes.error || blueprintsRes.error) {
    throw new InternalServerErrorException('Could not verify past semester registration status.')
  }

  const completedSet = new Set<number>(
    (regsRes.data || []).map((row: any) => Number(row.semester)).filter((n: number) => Number.isInteger(n)),
  )
  const blueprintSemesters = new Set<number>(
    (blueprintsRes.data || [])
      .filter((bp: any) => getBlueprintPathways(bp).length > 0)
      .map((bp: any) => Number(bp.semester))
      .filter((n: number) => Number.isInteger(n)),
  )

  const completed = [...completedSet].sort((a, b) => a - b)
  const missing = candidates.filter(sem => !completedSet.has(sem) && blueprintSemesters.has(sem))
  return {
    enabled: true,
    required: missing.length > 0,
    missing_semesters: missing,
    completed_semesters: completed,
  }
}
