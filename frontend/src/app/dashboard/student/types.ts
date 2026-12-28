export interface StudentInfo {
  id?: string
  full_name: string
  register_number?: string
  current_semester: number
  academic_year_joined: number | null
  department_name: string
  department_code?: string
  campus_name: string
}

export interface EnrolledCourse {
  slotNumber: number
  id: string
  courseCode: string
  title: string
  credits: number
  category: string
  departmentName: string
  status: string
  isConfirmed: boolean
}

export interface RegistrationWindow {
  isOpen: boolean
  deadline: string | null
  isClosingSoon: boolean
  hoursRemaining: number | null
  academicYear: number | null
  semesterParity?: 'odd' | 'even'
  minCredits: number
  maxCredits: number
}
