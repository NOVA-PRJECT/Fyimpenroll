import {
  expectedRegisterPrefix,
  isRegisterNumberRequired,
  isValidRegisterNumber,
  registerNumberErrorMessage,
} from '@fyimp/contracts'

export interface RegisterNumberState {
  value: string | null
  valid: boolean
  required: boolean
  department_code: string | null
  academic_year_joined: number | null
  expected_prefix: string | null
  format_hint: string
}

export function resolveRegisterNumberState(input: {
  role?: string | null
  currentSemester?: number | null
  registerNumber?: string | null
  departmentCode?: string | null
  academicYearJoined?: number | string | null
}): RegisterNumberState {
  if (input.role !== 'student') {
    return {
      value: null,
      valid: true,
      required: false,
      department_code: null,
      academic_year_joined: null,
      expected_prefix: null,
      format_hint: registerNumberErrorMessage(),
    }
  }
  const value = input.registerNumber ?? null
  const departmentCode = input.departmentCode ?? null
  const academicYearJoined = typeof input.academicYearJoined === 'number'
    ? input.academicYearJoined
    : typeof input.academicYearJoined === 'string' && /^\d{4}$/.test(input.academicYearJoined.trim())
      ? Number(input.academicYearJoined.trim())
      : null
  return {
    value,
    valid: isValidRegisterNumber(value, departmentCode, academicYearJoined),
    required: isRegisterNumberRequired('student', input.currentSemester, value, departmentCode, academicYearJoined),
    department_code: departmentCode,
    academic_year_joined: academicYearJoined,
    expected_prefix: expectedRegisterPrefix(departmentCode, academicYearJoined),
    format_hint: registerNumberErrorMessage(departmentCode, academicYearJoined),
  }
}
