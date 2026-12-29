/**
 * Backend API Endpoints on NestJS
 */

export const API_ENDPOINTS = {
  // System Health
  HEALTH: '/api/health',

  // Auth & Recovery
  AUTH_LOGIN: '/api/auth/login',
  AUTH_LOGOUT: '/api/auth/logout',
  AUTH_PROFILE: '/api/auth/profile',
  AUTH_SESSION: '/api/auth/session',
  AUTH_CHANGE_PASSWORD: '/api/auth/change-password',
  AUTH_SYNC_PASSWORD_STATUS: '/api/auth/sync-password-status',
  AUTH_RECOVERY_REQUEST: '/api/auth/recovery/request',
  AUTH_COMPLETE_PASSWORD_RESET: '/api/auth/complete-password-reset',

  // Consent
  CONSENT_STATUS: '/api/consent/status',
  CONSENT_ACCEPT: '/api/consent/accept',

  // Student
  STUDENT_DASHBOARD: '/api/student/overview',
  STUDENT_TIMETABLE: '/api/student/timetable',
  STUDENT_COURSES: '/api/student/courses',
  STUDENT_ATTENDANCE: '/api/student/attendance',
  STUDENT_REGISTER_NUMBER: '/api/student/register-number',
  STUDENT_PROFILE_PHOTO: '/api/student/profile-photo',
  CREDIT_LEDGER_ME: '/api/credit-ledger/me',
  CREDIT_LEDGER: (studentId: string) => `/api/credit-ledger/${studentId}`,
  STUDENT_CAMPUS_SIGN_IN: '/api/attendance/campus/sign-in',
  CAMPUS_SIGN_IN: '/api/attendance/campus/sign-in',
  CAMPUS_STATUS: '/api/attendance/campus/status',
  CAMPUS_ROSTER: '/api/attendance/campus/roster',

  // Past Registrations
  PAST_REG_STATUS: '/api/past-registrations/status',
  PAST_REG_BLUEPRINT: '/api/past-registrations/blueprint',
  PAST_REG_SUBMIT: '/api/past-registrations/submit',

  // Course Registrations & Allocation Swap
  REG_BLUEPRINT: '/api/registrations/blueprint',
  REG_MY: '/api/registrations/my',
  REG_PATHWAY_SLOTS: '/api/registrations/pathway-slots',
  REG_SUBMIT: '/api/registrations/submit',
  REG_AVAILABLE_SEATS: '/api/registrations/available-seats',
  REG_UPDATE_SLOT: '/api/registrations/update-slot',

  // Teacher / Faculty
  FACULTY_SCHEDULED_PERIODS: '/api/attendance/period/teacher-schedule',
  FACULTY_COURSES: '/api/faculty/courses',
  FACULTY_ATTENDANCE: '/api/faculty/attendance',
  ASSESSMENTS: (courseId: string, deliveryId: string) =>
    `/api/assessments/${encodeURIComponent(courseId)}/${encodeURIComponent(deliveryId)}`,

  // Period Marking
  PERIOD_ATTENDANCE_CURRENT: '/api/attendance/period/current',
  PERIOD_ATTENDANCE_SUBMIT: '/api/attendance/period/submit',
  PERIOD_ATTENDANCE_ROSTER: '/api/attendance/period/roster',
  PERIOD_COPY_NEXT: '/api/attendance/period/copy-to-next-period',

  // HOD
  HOD_ABSENCE_SUMMARY: '/api/attendance/campus/roster',
  HOD_CATALOG_READINESS: '/api/hod/catalog-readiness',
  HOD_COURSES: '/api/hod/courses',
  HOD_EXPORT_STUDENTS: '/api/hod/export-students-excel',
  FACULTY_DEFAULTERS: '/api/faculty/defaulters',
  PERIOD_DEPT_SLOTS: '/api/attendance/period/slots',
  PERIOD_DEPT_ROSTER: '/api/attendance/period/roster',
  EXPORT_REGISTRATIONS: '/api/export/registrations',

  // Campus Director
  DIRECTOR_SETTINGS: '/api/director/settings',
  DIRECTOR_ATTENDANCE_SETTINGS: '/api/director/attendance-settings',
  TIMETABLE_ENTRIES: '/api/timetable/entries',
};
