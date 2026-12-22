'use client'
import photoStyles from '@/components/profile-photo.module.css'

import { useDataRevision } from '@/core/hooks/useDataRevision'
import { refreshDatasets } from '@/core/data-cache'

import LoadingState from '@/components/LoadingState'

import { CalendarDays as UiCalendarDays, Check as UiCheck, Clock as UiClock, FileText as UiFileText, Info as UiInfo, TriangleAlert as UiTriangleAlert } from 'lucide-react'

import { logoutPortal } from '@/core/security/logout'

import { useState, useEffect } from 'react'
import AccessibleModal from '@/components/AccessibleModal'
import { House, Camera, Hash, X, ChevronRight, ArrowUpRight, LibraryBig } from 'lucide-react'
import UniversityLogo from '@/components/UniversityLogo'
import NavigationLink from '@/components/NavigationLink'
import {
  LogOut,
  LayoutDashboard,
  Bell,
  Calendar,
  RefreshCw,
  MapPin,
  BookOpen,
  Award
} from 'lucide-react'

import styles from './student-dashboard.module.css'
import { useBfcacheGuard } from '@/core/hooks/useBfcacheGuard'
import CampusSignInCard from './CampusSignInCard'
import ProfilePhotoModal from './ProfilePhotoModal'
import CreditLedgerView from '@/components/credit-ledger/CreditLedgerView'
import { RegistrationWindow } from './page'
import { ProfilePhotoStatus } from '@/core/profile-photo'
import { projectReadData } from '@fyimp/contracts'
import { useCurrentTime } from '@/core/hooks/useCurrentTime'

interface StudentInfo {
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

interface StudentDashboardClientProps {
  studentInfo: StudentInfo
  hasSubmission: boolean
  hasRegistration?: boolean
  allocationCompleted?: boolean
  enrolledCourses?: EnrolledCourse[]
  totalRegisteredCredits?: number
  registrationWindow?: RegistrationWindow | null
  profilePhoto?: ProfilePhotoStatus | null
}

const DAYS = [
  { num: 1, name: 'Monday', short: 'Mon' },
  { num: 2, name: 'Tuesday', short: 'Tue' },
  { num: 3, name: 'Wednesday', short: 'Wed' },
  { num: 4, name: 'Thursday', short: 'Thu' },
  { num: 5, name: 'Friday', short: 'Fri' },
  { num: 6, name: 'Saturday', short: 'Sat' },
]

const PERIODS = [
  { num: 1, label: 'P1', time: '09:30 - 10:30' },
  { num: 2, label: 'P2', time: '10:30 - 11:30' },
  { num: 3, label: 'P3', time: '11:30 - 12:30' },
  { num: 4, label: 'P4', time: '13:30 - 14:30' },
  { num: 5, label: 'P5', time: '14:30 - 15:30' },
  { num: 6, label: 'P6', time: '15:30 - 16:30' },
]

function getCurrentUserDay(): number {
  const day = new Date().getDay() // 0 = Sun, 1 = Mon, ..., 5 = Fri, 6 = Sat
  if (day >= 1 && day <= 6) return day
  return 0 // Sunday has no scheduled teaching day.
}

type StudentTab = 'overview' | 'notifications' | 'courses' | 'timetable' | 'campus-signin' | 'credits'

const mobileTabs = [
  { id: 'overview', label: 'Home', Icon: House },
  { id: 'courses', label: 'Courses', Icon: BookOpen },
  { id: 'campus-signin', label: 'Sign in', Icon: MapPin },
  { id: 'timetable', label: 'Schedule', Icon: Calendar },
  { id: 'credits', label: 'Credits', Icon: Award },
] as const

export default function StudentDashboardClient({
  studentInfo,
  hasSubmission,
  hasRegistration = false,
  allocationCompleted = false,
  enrolledCourses = [],
  totalRegisteredCredits = 0,
  registrationWindow: storedWindow,
  profilePhoto = null,
}: StudentDashboardClientProps) {
  useBfcacheGuard()
  const [photoState, setPhotoState] = useState<ProfilePhotoStatus | null>(profilePhoto)
  const [photoModalOpen, setPhotoModalOpen] = useState(false)

  useEffect(() => {
    setPhotoState(profilePhoto)
  }, [profilePhoto])
  const clock = useCurrentTime(60000, storedWindow?.deadline)
  const registrationWindow = projectReadData('/api/student/dashboard-summary', { registrationWindow: storedWindow }, clock).registrationWindow
  const dataRevision = useDataRevision(["timetable","enrollment","assignments"])
  const [accountOpen, setAccountOpen] = useState(false)
  const [activeTab, setCurrentTab] = useState<StudentTab>('overview')
  function setActiveTab(tab: StudentTab) {
    setCurrentTab(tab)
    if (window.matchMedia('(max-width: 768px)').matches) {
      window.scrollTo({ top: 0, behavior: 'instant' })
    }
  }
  const [selectedDay, setSelectedDay] = useState<number | 'all'>('all')
  const mobileDay = selectedDay === 'all' ? getCurrentUserDay() || 1 : selectedDay
  const [loggingOut, setLoggingOut] = useState(false)
  const [timetableEntries, setTimetableEntries] = useState<{ day: number; period: number; courseId: string; courseCode: string; courseName: string; category: string; isLabBlock: boolean; id: string; course_id: string; day_of_week: number; period_number: number; start_time: string; end_time: string; course_title: string; course_code: string; teacher_name: string; time_slots?: {day_of_week: number; period_number: number}; courses?: {title: string; course_code: string} }[]>([])
  const [loadingTimetable, setLoadingTimetable] = useState(false)
  const [timetableError, setTimetableError] = useState('')
  const [classroomTimetableRequired, setClassroomTimetableRequired] = useState(true)
  const [timetableRefresh, setTimetableRefresh] = useState(0)

  // Load on tab entry, a cohort change, or an explicit refresh.
  useEffect(() => {
    if (activeTab === 'timetable') {
      const controller = new AbortController()
      async function loadTimetable() {
        setLoadingTimetable(true)
        try {
          const ay = registrationWindow?.academicYear
          if (!ay) throw new Error('The campus academic year is not available. Refresh the dashboard and try again.')
          const sem = studentInfo.current_semester || 1
          const res = await fetch(`/api/timetable/entries?academicYear=${encodeURIComponent(ay)}&semester=${sem}`, { cache: 'no-store', signal: controller.signal })
          const data = await res.json()
          if (!res.ok) throw new Error(typeof data.message === 'string' ? data.message : 'Unable to load your published timetable.')
          if (!controller.signal.aborted) { setTimetableEntries(data.entries || []); setClassroomTimetableRequired(data.classroomTimetableRequired !== false); setTimetableError('') }
        } catch (err) {
          if (!controller.signal.aborted) setTimetableError(err instanceof Error ? err.message : 'Unable to load your published timetable.')
        } finally {
          if (!controller.signal.aborted) setLoadingTimetable(false)
        }
      }
      void loadTimetable()
      return () => controller.abort()
    }
  }, [activeTab, studentInfo.id, studentInfo.current_semester, registrationWindow?.academicYear, dataRevision, timetableRefresh])

  async function handleLogout() {
    setLoggingOut(true)
    if (!await logoutPortal()) setLoggingOut(false)
  }

  const deadlineFormatted = registrationWindow?.deadline
    ? new Date(registrationWindow.deadline).toLocaleDateString('en-IN', {
        day: 'numeric',
        month: 'short',
        year: 'numeric',
        hour: '2-digit',
        minute: '2-digit',
      })
    : null

  // Contextual registration status state machine
  const isWindowOpen = registrationWindow?.isOpen ?? false
  const isRegistered = hasRegistration || (enrolledCourses && enrolledCourses.length > 0) || hasSubmission

  let regStatusBadge = '● Action Required'
  let regStatusClass = styles.regStatusPending
  let regDescription =
    'Review your semester blueprint, curriculum pathway, and select your ranked elective course choices for this semester.'
  let regCtaText = 'Enter Course Registration →'
  let regNotificationStatus = 'Pending Submission'
  let regNotificationColor = '#ea580c'

  if (!isWindowOpen) {
    if (isRegistered) {
      regStatusBadge = 'Registration Successful'
      regStatusClass = styles.regStatusSuccessful
      regDescription = `Your course registration for Semester ${studentInfo.current_semester} has been successfully completed and confirmed. Official papers are locked for this term.`
      regCtaText = 'View Registered Courses →'
      regNotificationStatus = 'Registration Successful'
      regNotificationColor = '#059669'
    } else {
      regStatusBadge = 'Window Closed'
      regStatusClass = styles.regStatusClosed
      regDescription = `The course registration window for Semester ${studentInfo.current_semester} is currently closed. You did not submit course preferences for this term.`
      regCtaText = 'View Registration Status →'
      regNotificationStatus = 'Window Closed (Incomplete)'
      regNotificationColor = '#dc2626'
    }
  } else {
    // Window is open
    if (allocationCompleted) {
      regStatusBadge = 'Courses Allocated & Confirmed'
      regStatusClass = styles.regStatusSubmitted
      regDescription =
        'You can adjust your course slots up to 3 times every 27 hours.'
      regCtaText = 'Adjust Course Slots →'
      regNotificationStatus = 'Courses Allocated & Confirmed'
      regNotificationColor = '#16a34a'
    } else if (hasSubmission) {
      regStatusBadge = 'Preferences Submitted'
      regStatusClass = styles.regStatusSubmitted
      regDescription =
        'Your course preferences for this semester are recorded. You can review or modify your elective rankings anytime while the registration window remains open.'
      regCtaText = 'Review & Update Course Preferences →'
      regNotificationStatus = 'Preferences Submitted'
      regNotificationColor = '#16a34a'
    }
  }

  if (studentInfo.current_semester === 11) {
    regStatusBadge = 'Programme completed'
    regDescription = 'You have completed semester 10. Your academic history remains available while your account awaits the separate graduation deletion action.'
    regCtaText = 'View academic history →'
    regNotificationStatus = 'Programme completed'
  }
  const initials = studentInfo.full_name.trim().split(/\s+/).slice(0, 2).map(part => part[0]).join('').toUpperCase()
  return (
    <div className={`${styles.pageWrapper} ${styles.app}`}>
      {/* ── UNIFIED EXECUTIVE TOP BAR (Matched to Director & HOD) ── */}
      <header className={styles.topBar}>
        <div className={styles.topBarLeft}>
          {/* 1. Portal Branding Block */}
          <div className={styles.topBarBranding}>
            <div className={styles.logoSmall}>
              <UniversityLogo
                alt="KU"
                width={27}
                height={30}
                style={{ width: 'auto', height: '30px' }}
                priority
              />
            </div>
            <div className={styles.topBarTitles}>
              <p className={styles.topBarTitle}>FYIMP Portal</p>
              <p className={styles.topBarSubtitle}>Student Portal</p>
            </div>
          </div>

          {/* Vertical Separator */}
          <div className={styles.topBarDivider} />

          {/* 2. Student Details Block (Desktop) */}
          {studentInfo && (
            <div className={styles.studentIdentity}>
              <p className={styles.studentNameHeader}>{studentInfo.full_name}</p>
              <div className={styles.studentBadges}>
                <span className={styles.metaBadge}>FYIMP Student</span>
                {studentInfo.campus_name && (
                  <span className={styles.metaBadge} title={studentInfo.campus_name}>
                    {studentInfo.campus_name}
                  </span>
                )}
                {studentInfo.department_name && (
                  <span className={styles.metaBadge} title={studentInfo.department_name}>
                    {studentInfo.department_name}
                  </span>
                )}
              </div>
            </div>
          )}
        </div>

        {/* 3. Action Controls */}
        <div className={styles.appActions}>
          <button type="button" aria-label="Registration updates" aria-pressed={activeTab === 'notifications'}
            onClick={() => setActiveTab(activeTab === 'notifications' ? 'overview' : 'notifications')}>
            <Bell size={22} />
            {isWindowOpen && <span className={styles.updateDot} />}
          </button>
          <button type="button" aria-label="Student account" aria-haspopup="dialog" onClick={() => setAccountOpen(true)}>
            {photoState?.eligible && photoState.photoUrl
              ? <img src={photoState.photoUrl} alt="" className={photoStyles.avatar} />
              : initials}
          </button>
        </div>
        <div className={styles.topBarRight}>
          {photoState?.eligible && (
            <button
              type="button"
              className={styles.profilePhotoBtn}
              onClick={() => setPhotoModalOpen(true)}
              title="View or update profile photo"
              aria-label="Manage profile photo"
            >
              {photoState.photoUrl ? (
                <img src={photoState.photoUrl} alt={studentInfo.full_name} className={photoStyles.avatar} />
              ) : (
                <span className={styles.profilePhotoFallback}>
                  {studentInfo.full_name.charAt(0).toUpperCase()}
                </span>
              )}
            </button>
          )}
          <NavigationLink
            href="/dashboard/student/register-number"
            className={styles.logoutBtn}
            title="Edit register number"
            aria-label="Edit register number"
          >
            <Hash size={16} />
            <span className={styles.logoutText}>{studentInfo.register_number || 'Register No'}</span>
          </NavigationLink>
          <button
            type="button"
            className={styles.logoutBtn}
            onClick={handleLogout}
            disabled={loggingOut}
            title="Log out of portal"
          >
            <LogOut size={16} />
            <span className={styles.logoutText}>{loggingOut ? 'Logging out…' : 'Logout'}</span>
          </button>
        </div>
      </header>

      {/* ── RESPONSIVE TAB BAR (Top on Desktop, Fixed Bottom on Mobile) ── */}
      <nav className={styles.tabBar} aria-label="Student Navigation">
        <button
          type="button"
          className={`${styles.tabBtn} ${activeTab === 'overview' ? styles.tabActive : ''}`}
          onClick={() => setActiveTab('overview')}
        >
          <div className={styles.tabIconWrapper}>
            <LayoutDashboard size={18} className={styles.tabIcon} />
          </div>
          <span className={styles.tabText}>Overview</span>
        </button>

        <button
          type="button"
          className={`${styles.tabBtn} ${activeTab === 'notifications' ? styles.tabActive : ''}`}
          onClick={() => setActiveTab('notifications')}
        >
          <div className={styles.tabIconWrapper}>
            <Bell size={18} className={styles.tabIcon} />
            {registrationWindow?.isOpen && (
              <span className={`${styles.tabBadgeDot} ${registrationWindow.isClosingSoon ? styles.tabBadgeDotAlert : ''}`} />
            )}
          </div>
          <span className={styles.tabText}>Registration updates</span>
          {registrationWindow?.isOpen && (
            <span
              className={`${styles.tabBadge} ${
                registrationWindow.isClosingSoon ? styles.tabBadgeAlert : styles.tabBadgeOpen
              }`}
            >
              {registrationWindow.isClosingSoon ? 'Closing' : 'Open'}
            </span>
          )}
        </button>

        <button
          type="button"
          className={`${styles.tabBtn} ${activeTab === 'courses' ? styles.tabActive : ''}`}
          onClick={() => setActiveTab('courses')}
        >
          <div className={styles.tabIconWrapper}>
            <BookOpen size={18} className={styles.tabIcon} />
          </div>
          <span className={styles.tabText}>Enrolled</span>
          {enrolledCourses.length > 0 && (
            <span className={`${styles.tabBadge} ${styles.tabBadgeOpen}`}>
              {enrolledCourses.length}
            </span>
          )}
        </button>

        <button
          type="button"
          className={`${styles.tabBtn} ${activeTab === 'timetable' ? styles.tabActive : ''}`}
          onClick={() => setActiveTab('timetable')}
        >
          <div className={styles.tabIconWrapper}>
            <Calendar size={18} className={styles.tabIcon} />
          </div>
          <span className={styles.tabText}>Timetable</span>
        </button>

        <button
          type="button"
          className={`${styles.tabBtn} ${activeTab === 'campus-signin' ? styles.tabActive : ''}`}
          onClick={() => setActiveTab('campus-signin')}
        >
          <div className={styles.tabIconWrapper}>
            <MapPin size={18} className={styles.tabIcon} />
          </div>
          <span className={styles.tabText}>Sign-In</span>
        </button>

        <button
          type="button"
          className={`${styles.tabBtn} ${activeTab === 'credits' ? styles.tabActive : ''}`}
          onClick={() => setActiveTab('credits')}
        >
          <div className={styles.tabIconWrapper}>
            <Award size={18} className={styles.tabIcon} />
          </div>
          <span className={styles.tabText}>Ledger</span>
        </button>
      </nav>

      <nav className={styles.dock} aria-label="Student Navigation">
        {mobileTabs.map(({ id, label, Icon }) => (
          <button type="button" key={id} aria-current={activeTab === id ? 'page' : undefined}
            onClick={() => setActiveTab(id)}>
            <span><Icon size={21} strokeWidth={activeTab === id ? 2.5 : 2} /></span>
            {label}
          </button>
        ))}
      </nav>

      {accountOpen && (
        <AccessibleModal className={styles.accountOverlay} label="Student account" onClose={() => setAccountOpen(false)} busy={loggingOut}>
          <div className={styles.sheetBackdrop} onClick={() => !loggingOut && setAccountOpen(false)}>
            <section className={styles.sheet} onClick={event => event.stopPropagation()}>
              <header>
                <h2>{studentInfo.full_name}</h2>
                <button type="button" aria-label="Close account" disabled={loggingOut} onClick={() => setAccountOpen(false)}><X size={20} /></button>
              </header>
              <p>{studentInfo.department_name}</p>
              <p>{studentInfo.campus_name}</p>
              <p>Semester {studentInfo.current_semester} · Joined {studentInfo.academic_year_joined || '—'}</p>
              {studentInfo.register_number && (
                <p>Register no: <strong>{studentInfo.register_number}</strong></p>
              )}
              <NavigationLink href="/dashboard/student/register-number" onClick={() => setAccountOpen(false)}>
                <Hash size={20} /> Edit register number
              </NavigationLink>
              {photoState?.eligible && (
                <button type="button" disabled={loggingOut} onClick={() => { setAccountOpen(false); setPhotoModalOpen(true) }}>
                  <Camera size={20} /> Manage profile photo
                </button>
              )}
              <button type="button" disabled={loggingOut} onClick={handleLogout}>
                <LogOut size={20} /> {loggingOut ? 'Logging out…' : 'Log out'}
              </button>
            </section>
          </div>
        </AccessibleModal>
      )}

      {/* ── TAB CONTENT PANES ── */}
      <main className={styles.tabContentWrapper}>

        {/* ── TAB 1: OVERVIEW (Student Academic Profile & Course Registration CTA) ── */}
        {activeTab === 'overview' && (
          <>
            {studentInfo ? (
              <>
                <section className={styles.studentPass}>
                  <span>Semester {studentInfo.current_semester}</span>
                  <h1>{studentInfo.full_name}</h1>
                  <p>{studentInfo.department_name}</p>
                  <div>
                    <button type="button" onClick={() => setActiveTab('courses')}>
                      <strong>{enrolledCourses.length}</strong> {enrolledCourses.length === 1 ? 'Course' : 'Courses'} <ChevronRight size={15} />
                    </button>
                    <button type="button" onClick={() => setActiveTab('credits')}>
                      <strong>{totalRegisteredCredits}</strong> {totalRegisteredCredits === 1 ? 'Credit' : 'Credits'} <ChevronRight size={15} />
                    </button>
                  </div>
                </section>
                {/* 1. Hero Profile Card */}
                <div className={styles.heroProfileCard}>
                  <div className={styles.heroAvatar}>
                    {studentInfo.full_name.charAt(0).toUpperCase()}
                  </div>
                  <div className={styles.heroMeta}>
                    <h1 className={styles.heroName}>{studentInfo.full_name}</h1>
                    <p className={styles.heroRole}>Five-Year Integrated Master&apos;s Programme (FYIMP)</p>
                    <div className={styles.heroChips}>
                      <span className={styles.heroChipSem}>Semester {studentInfo.current_semester}</span>
                      {studentInfo.department_name && (
                        <span className={styles.heroChip}>{studentInfo.department_name}</span>
                      )}
                      {studentInfo.campus_name && (
                        <span className={styles.heroChip}>{studentInfo.campus_name}</span>
                      )}
                    </div>
                  </div>
                </div>

                {/* 2. Responsive 2-Column Dashboard Grid */}
                <div className={styles.dashboardGrid}>
                  {/* Left Main Column: Primary Actions & Academic Profile */}
                  <div className={styles.mainCol}>
                    {/* Course Registration Action Card */}
                    <div className={styles.registrationCard}>
                      <div className={styles.regCardHeader}>
                        <h2 className={styles.regCardTitle}>Course Registration</h2>
                        <span className={`${styles.regStatusBadge} ${regStatusClass}`}>
                          {regStatusBadge}
                        </span>
                      </div>

                      <p className={styles.regDescription}>{regDescription}</p>

                      {studentInfo.current_semester === 11 ? <button className={styles.regCtaBtn} onClick={() => setActiveTab('credits')}>View credit ledger →</button> : <NavigationLink
                        href="/dashboard/student/register"
                        className={styles.regCtaBtn}
                      >
                        {regCtaText}
                      </NavigationLink>}

                      {isWindowOpen && deadlineFormatted && studentInfo.current_semester !== 11 && (
                        <button className={styles.deadline} onClick={() => setActiveTab('notifications')}>
                          <UiClock size={16} /> Closes {deadlineFormatted} <ChevronRight size={16} />
                        </button>
                      )}
                      <p className={styles.regHintText}>
                        {isWindowOpen
                          ? 'Registration window is currently open. Ensure your final preferences or slot choices are saved before the deadline.'
                          : 'Registration window is closed. Official courses for this semester are confirmed and locked.'}
                      </p>
                    </div>

                    {/* Academic Information Card */}
                    <div className={styles.academicCard}>
                      <h3 className={styles.academicCardTitle}>Academic Information</h3>
                      <div className={styles.detailGrid}>
                        <div className={styles.detailBox}>
                          <span className={styles.detailBoxLabel}>Department</span>
                          <span className={styles.detailBoxValue}>{studentInfo.department_name || '—'}</span>
                        </div>
                        <div className={styles.detailBox}>
                          <span className={styles.detailBoxLabel}>Campus</span>
                          <span className={styles.detailBoxValue}>{studentInfo.campus_name || '—'}</span>
                        </div>
                        <div className={styles.detailBox}>
                          <span className={styles.detailBoxLabel}>Current Semester</span>
                          <span className={styles.detailBoxValue}>Semester {studentInfo.current_semester}</span>
                        </div>
                        <div className={styles.detailBox}>
                          <span className={styles.detailBoxLabel}>Academic Year Joined</span>
                          <span className={styles.detailBoxValue}>{studentInfo.academic_year_joined || '—'}</span>
                        </div>
                      </div>
                    </div>
                  </div>

                  {/* Right Sidebar Column: Navigation Shortcuts & Study Hub */}
                  <div className={styles.sidebarCol}>
                    {/* Quick Navigation Card */}
                    <div className={styles.quickNavCard}>
                      <h3 className={styles.quickNavTitle}>Quick Navigation</h3>
                      <div className={styles.quickNavList}>
                        <button
                          type="button"
                          className={styles.quickNavItem}
                          onClick={() => setActiveTab('courses')}
                        >
                          <span>Enrolled Courses</span>
                          <span className={styles.quickNavPill}>{enrolledCourses.length}</span>
                        </button>
                        <button
                          type="button"
                          className={styles.quickNavItem}
                          onClick={() => setActiveTab('timetable')}
                        >
                          <span>Weekly Timetable</span>
                          <span>→</span>
                        </button>
                        <button
                          type="button"
                          className={styles.quickNavItem}
                          onClick={() => setActiveTab('campus-signin')}
                        >
                          <span>Campus Sign-In</span>
                          <span>→</span>
                        </button>
                        <button
                          type="button"
                          className={styles.quickNavItem}
                          onClick={() => setActiveTab('credits')}
                        >
                          <span>Degree Credit Ledger</span>
                          <span>→</span>
                        </button>
                        <button
                          type="button"
                          className={styles.quickNavItem}
                          onClick={() => setActiveTab('notifications')}
                        >
                          <span>Notifications & Deadlines</span>
                          <span>→</span>
                        </button>
                      </div>
                    </div>

                    {/* FYIMP Study Hub Card (Clean institutional style, no gold) */}
                    <div className={styles.studyCard}>
                      <a className={styles.hubLink} href="https://fyimphub.vercel.app" target="_blank" rel="noopener noreferrer">
                        <LibraryBig size={23} /><span><strong>FYIMP Study Hub</strong>Notes, syllabi and question papers</span><ArrowUpRight size={19} />
                      </a>
                      <div className={styles.studyCardHeader}>
                        <span className={styles.studyBadge}>Academic Resource</span>
                      </div>
                      <h3 className={styles.studyTitle}>FYIMP Study Hub</h3>
                      <p className={styles.studyDesc}>
                        Access syllabus copies, learning materials, notes, and semester-wise question pools curated by KUC Mangattuparamba FYIMP students.
                      </p>
                      <a
                        href="https://fyimphub.vercel.app"
                        target="_blank"
                        rel="noopener noreferrer"
                        className={styles.studyBtn}
                      >
                        Visit Study Hub ↗
                      </a>
                    </div>
                  </div>
                </div>
              </>
            ) : (
              <p className={styles.profileError}>Unable to load student profile. Please refresh the page.</p>
            )}
          </>
        )}

        {/* ── TAB 2: NOTIFICATIONS (Window Status & Academic Deadlines) ── */}
        {activeTab === 'notifications' && (
          <div className={styles.notificationSection}>
            {/* Main Window Status Banner */}
            {registrationWindow && (
              <div
                className={`${styles.windowBanner} ${
                  !registrationWindow.isOpen
                    ? styles.closed
                    : registrationWindow.isClosingSoon
                    ? styles.closingSoon
                    : styles.open
                }`}
                style={{ borderRadius: '0.75rem', padding: '1rem 1.25rem' }}
              >
                <div className={styles.windowDot} />
                <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', width: '100%', flexWrap: 'wrap', gap: '0.75rem' }}>
                  <span>
                    {!registrationWindow.isOpen ? (
                      <><UiInfo size="1em" aria-hidden="true" className="inline-block shrink-0 align-[-0.125em]" /> <strong>Registration Window Closed:</strong> Course registration is currently closed for Semester {studentInfo?.current_semester ?? 1}.</>
                    ) : registrationWindow.isClosingSoon ? (
                      <><UiTriangleAlert size="1em" aria-hidden="true" className="inline-block shrink-0 align-[-0.125em]" /> <strong>Closing Soon:</strong> Course registration closes in <strong>{registrationWindow.hoursRemaining ?? 0} hour{registrationWindow.hoursRemaining === 1 ? '' : 's'}</strong>!</>
                    ) : (
                      <><UiCheck size="1em" aria-hidden="true" className="inline-block shrink-0 align-[-0.125em]" /> <strong>Registration Open:</strong> You can submit or adjust course preferences for Semester {studentInfo?.current_semester ?? 1}.</>
                    )}
                  </span>
                  {registrationWindow.isOpen && (
                    <NavigationLink
                      href="/dashboard/student/register"
                      style={{
                        background: registrationWindow.isClosingSoon ? '#e11d48' : "var(--portal-primary,#002147)",
                        color: '#ffffff',
                        padding: '0.4rem 0.85rem',
                        borderRadius: '0.4rem',
                        fontSize: '0.75rem',
                        fontWeight: 700,
                        textDecoration: 'none',
                        display: 'inline-block',
                      }}
                    >
                      {hasSubmission ? 'Update Preferences →' : 'Register Electives Now →'}
                    </NavigationLink>
                  )}
                </div>
              </div>
            )}

            {/* Registration Window Parameters Card */}
            <div className={styles.notificationCard}>
              <div className={styles.notificationCardHeader}>
                <h3 className={styles.notificationCardTitle}>
                  <span><UiCalendarDays size="1em" aria-hidden="true" className="inline-block shrink-0 align-[-0.125em]" /></span> Registration Window & Deadline Settings
                </h3>
                <span
                  style={{
                    fontSize: '0.7rem',
                    fontWeight: 700,
                    padding: '0.2rem 0.6rem',
                    borderRadius: '9999px',
                    background: registrationWindow?.isOpen ? "var(--portal-success-bg,#dcfce7)" : "var(--portal-danger-bg,#fee2e2)",
                    color: registrationWindow?.isOpen ? "var(--portal-success-text,#15803d)" : "var(--portal-danger-text,#b91c1c)",
                  }}
                >
                  {registrationWindow?.isOpen ? 'WINDOW OPEN' : 'WINDOW CLOSED'}
                </span>
              </div>

              <div className={styles.notificationGrid}>
                <div className={styles.notificationItem}>
                  <span className={styles.notificationItemLabel}>Scheduled Deadline</span>
                  <span className={styles.notificationItemValue}>{deadlineFormatted || 'Not Scheduled'}</span>
                </div>

                <div className={styles.notificationItem}>
                  <span className={styles.notificationItemLabel}>Credit Requirement</span>
                  <span className={styles.notificationItemValue}>
                    {registrationWindow?.minCredits ?? 20} to {registrationWindow?.maxCredits ?? 24} Credits
                  </span>
                </div>

                <div className={styles.notificationItem}>
                  <span className={styles.notificationItemLabel}>Academic Year</span>
                  <span className={styles.notificationItemValue}>
                    {registrationWindow?.academicYear ?? '—'}
                  </span>
                </div>

                <div className={styles.notificationItem}>
                  <span className={styles.notificationItemLabel}>Your Current Status</span>
                  <span className={styles.notificationItemValue} style={{ color: regNotificationColor }}>
                    {regNotificationStatus}
                  </span>
                </div>
              </div>
            </div>
          </div>
        )}

        {/* ── TAB 3: ENROLLED COURSES ── */}
        {activeTab === 'courses' && (
          <div className={styles.enrolledSection} style={{ marginTop: 0 }}>
            <div className={styles.enrolledHeader}>
              <div className={styles.enrolledTitleGroup}>
                <h2 className={styles.enrolledTitle}>
                   My Enrolled Courses — Semester {studentInfo?.current_semester ?? 1}
                </h2>
                <p className={styles.enrolledSubtitle}>
                  Official papers registered and allocated for your current semester
                </p>
              </div>
              {totalRegisteredCredits > 0 && (
                <div className={styles.creditsTotalBadge}>
                  {totalRegisteredCredits} Total Credits Enrolled
                </div>
              )}
            </div>

            {enrolledCourses && enrolledCourses.length > 0 ? (
              <div className={styles.courseGrid}>
                {enrolledCourses.map((c) => {
                  const catUpper = (c.category || '').toUpperCase()
                  let catClass = styles.catGeneral
                  if (catUpper.includes('DSC') || catUpper.includes('DSE')) catClass = styles.catDsc
                  else if (catUpper.includes('AEC')) catClass = styles.catAec
                  else if (catUpper.includes('SEC')) catClass = styles.catSec
                  else if (catUpper.includes('VAC')) catClass = styles.catVac
                  else if (catUpper.includes('MDC')) catClass = styles.catMdc

                  return (
                    <div key={c.id || c.courseCode} className={styles.courseCard}>
                      <div className={styles.cardTopRow}>
                        <span className={styles.slotBadge}>Paper {c.slotNumber}</span>
                        <span className={`${styles.categoryBadge} ${catClass}`}>
                          {c.category}
                        </span>
                      </div>

                      <div className={styles.cardMainBody}>
                        <span className={styles.cardCourseCode}>{c.courseCode}</span>
                        <h3 className={styles.cardCourseTitle}>{c.title}</h3>
                      </div>

                      <div className={styles.cardFooter}>
                        <span className={styles.cardDeptName} title={c.departmentName}>
                          {c.departmentName}
                        </span>
                        <span className={styles.cardCreditPill}>
                          {c.credits} cr
                        </span>
                      </div>

                      <div>
                        {c.isConfirmed ? (
                          <span className={styles.statusPillConfirmed}>
                            <UiCheck size="1em" aria-hidden="true" className="inline-block shrink-0 align-[-0.125em]" /> {c.status}
                          </span>
                        ) : (
                          <span className={styles.statusPillPending}>
                            <UiClock size="1em" aria-hidden="true" className="inline-block shrink-0 align-[-0.125em]" /> {c.status}
                          </span>
                        )}
                      </div>
                    </div>
                  )
                })}
              </div>
            ) : (
              <div className={styles.emptyCoursesCard}>
                <div className={styles.emptyCoursesIcon}><UiFileText size="1em" aria-hidden="true" className="inline-block shrink-0 align-[-0.125em]" /></div>
                <h3 className={styles.emptyCoursesTitle}>
                  {hasSubmission
                    ? 'Preferences Submitted — Allocation in Progress'
                    : 'No Courses Registered Yet'}
                </h3>
                <p className={styles.emptyCoursesText}>
                  {hasSubmission
                    ? `Your course preferences for Semester ${studentInfo?.current_semester ?? 1} have been received. Official course allocations will appear here once finalized by the administration.`
                    : `You have not submitted course preferences for Semester ${studentInfo?.current_semester ?? 1}. Please select your academic track and submit your ranked choices.`}
                </p>
                <NavigationLink
                  href="/dashboard/student/register"
                  className={styles.registerLink}
                  style={{ display: 'inline-flex', padding: '0.65rem 1.25rem', marginTop: '0.25rem' }}
                >
                  {hasSubmission ? 'Review / Update Preferences →' : 'Select Track & Register Courses →'}
                </NavigationLink>
              </div>
            )}
          </div>
        )}

        {/* ── TAB 4: TIMETABLE ── */}
        {activeTab === 'timetable' && (
          <div className={styles.enrolledSection} style={{ marginTop: 0 }}>
            <div className={styles.enrolledHeader}>
              <div className={styles.enrolledTitleGroup}>
                <h2 className={styles.enrolledTitle}>
                  <span><UiCalendarDays size="1em" aria-hidden="true" className="inline-block shrink-0 align-[-0.125em]" /></span> Weekly Academic Schedule — Semester {studentInfo?.current_semester ?? 1}
                </h2>
                <p className={styles.enrolledSubtitle}>
                  Assigned lecture and lab blocks across Periods 1 to 6 (Monday to Saturday)
                </p>
              </div>
              <button
                type="button"
                className={styles.timetableRefreshBtn}
                onClick={() => void refreshDatasets([
                  `/api/timetable/entries?academicYear=${encodeURIComponent(registrationWindow?.academicYear || '')}&semester=${studentInfo.current_semester || 1}`,
                ], () => setTimetableRefresh(value => value + 1))}
                disabled={loadingTimetable}
                aria-busy={loadingTimetable}
              >
                <RefreshCw size={16} aria-hidden="true" /> {loadingTimetable ? 'Refreshing…' : 'Refresh timetable'}
              </button>
            </div>

            {/* Day Selector Bar */}
            {timetableError && <p role="alert">{timetableError}</p>}
            {!classroomTimetableRequired && <p role="status">No classroom timetable is required for this research or project cohort.</p>}
            {!timetableError && classroomTimetableRequired && <>
            <div className={styles.daySelectorBar}>
              <button
                type="button"
                className={`${styles.daySelectBtn} ${styles.fullWeekBtn} ${selectedDay === 'all' ? styles.daySelectBtnActive : ''}`}
                onClick={() => setSelectedDay('all')}
              >
                Full Week
              </button>
              {DAYS.map((d) => (
                <button
                  key={d.num}
                  type="button"
                  className={`${styles.daySelectBtn} ${selectedDay === d.num ? styles.daySelectBtnActive : ''}`}
                  data-mobile-active={mobileDay === d.num}
                  onClick={() => setSelectedDay(d.num)}
                >
                  {d.short}
                </button>
              ))}
            </div>

            <div className={styles.mobileScrollHint}>
              <span>⇄ Swipe horizontally to explore full daily schedule</span>
            </div>

            <div className={styles.timetableContainer}>
              {loadingTimetable ? (
                <LoadingState layout="timetable" message="Loading your weekly class schedule…" />
              ) : (
                <>
                  {/* Desktop Grid View */}
                  <div className={styles.desktopTimetable}>
                    <table className={styles.timetableTable}>
                      <thead>
                        <tr>
                          <th className={`${styles.timetableTh} ${styles.timetableThDay}`}>Day</th>
                          {PERIODS.map((p) => (
                            <th key={p.num} className={styles.timetableTh}>
                              <div>{p.label}</div>
                              <div style={{ fontSize: '0.62rem', fontWeight: 500, color: "var(--portal-muted,#64748b)" }}>{p.time}</div>
                            </th>
                          ))}
                        </tr>
                      </thead>
                      <tbody>
                        {(selectedDay === 'all' ? DAYS : DAYS.filter((d) => d.num === selectedDay)).map((day) => (
                          <tr key={day.num}>
                            <td className={styles.timetableDayCell}>{day.name}</td>
                            {PERIODS.map((period) => {
                              const matchingEntry = timetableEntries.find(
                                (e) =>
                                  e.day === day.num &&
                                  e.period === period.num,
                              )

                              return (
                                <td key={period.num} className={styles.timetableTd}>
                                  {matchingEntry ? (
                                    <div
                                      className={`${styles.timetableSlotFilled} ${
                                        matchingEntry.isLabBlock ? styles.timetableSlotLab : ''
                                      }`}
                                    >
                                      <div>
                                        <div className={styles.timetableCourseCode}>{matchingEntry.courseCode}</div>
                                        <div className={styles.timetableCourseTitle} title={matchingEntry.courseName}>
                                          {matchingEntry.courseName}
                                        </div>
                                      </div>
                                      <div className={styles.timetableMetaRow}>
                                        <span>{matchingEntry.category || 'Core'}</span>
                                        {matchingEntry.isLabBlock && (
                                          <span className={styles.timetableLabBadge}>Lab</span>
                                        )}
                                      </div>
                                    </div>
                                  ) : (
                                    <div className={styles.timetableSlotEmpty}>—</div>
                                  )}
                                </td>
                              )
                            })}
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>

                  {/* Mobile Vertical Period Schedule */}
                  {(() => {
                    const activeDayObj = DAYS.find((d) => d.num === mobileDay) || DAYS[0]
                    const currentTodayNum = getCurrentUserDay()
                    const isToday = activeDayObj.num === currentTodayNum

                    return (
                      <div className={styles.mobileTimetable}>
                        <div className={styles.mobileDayHeader}>
                          <div className={styles.mobileDayTitle}>
                            <span>{activeDayObj.name}</span>
                            {isToday && <span className={styles.todayBadge}>Today</span>}
                          </div>
                          <span className={styles.mobileDaySub}>{PERIODS.filter(period => timetableEntries.some(entry => entry.day === mobileDay && entry.period === period.num)).length} of {PERIODS.length} periods booked</span>
                        </div>

                        <div className={styles.verticalPeriodList}>
                          {PERIODS.map((period) => {
                            const matchingEntry = timetableEntries.find(
                              (e) =>
                                e.day === activeDayObj.num &&
                                e.period === period.num,
                            )

                            return (
                              <div key={period.num} className={styles.verticalPeriodCard}>
                                <div className={styles.verticalPeriodTimeCol}>
                                  <span className={styles.verticalPeriodNum}>{period.label}</span>
                                  <span className={styles.verticalPeriodTime}>{period.time}</span>
                                </div>

                                <div className={styles.verticalPeriodContent}>
                                  {matchingEntry ? (
                                    <div
                                      className={`${styles.verticalPeriodFilled} ${
                                        matchingEntry.isLabBlock ? styles.verticalPeriodLab : ''
                                      }`}
                                    >
                                      <div className={styles.verticalPeriodHeader}>
                                        <span className={styles.verticalCourseCode}>{matchingEntry.courseCode}</span>
                                        <div className={styles.verticalBadgeGroup}>
                                          <span className={styles.verticalCategoryBadge}>
                                            {matchingEntry.category || 'Core'}
                                          </span>
                                          {matchingEntry.isLabBlock && (
                                            <span className={styles.timetableLabBadge}>Lab</span>
                                          )}
                                        </div>
                                      </div>
                                      <div className={styles.verticalCourseTitle}>
                                        {matchingEntry.courseName}
                                      </div>
                                    </div>
                                  ) : (
                                    <div className={styles.verticalPeriodEmpty}>
                                      <span>— Free Period / No Class —</span>
                                    </div>
                                  )}
                                </div>
                              </div>
                            )
                          })}
                        </div>
                      </div>
                    )
                  })()}
                </>
              )}
            </div>
            </>}
          </div>
        )}

        {/* ── TAB 5: CAMPUS SIGN-IN ── */}
        {activeTab === 'campus-signin' && (
          <div style={{ width: '100%', margin: '0 auto' }}>
            <CampusSignInCard
              key={studentInfo?.id}
              studentId={studentInfo?.id}
              campusName={studentInfo?.campus_name || 'Campus'}
            />
          </div>
        )}

        {/* ── TAB 6: CREDIT LEDGER ── */}
        {activeTab === 'credits' && (
          <div style={{ width: '100%' }}>
            <CreditLedgerView studentId="me" />
          </div>
        )}

      </main>
      {photoModalOpen && photoState?.eligible && (
        <ProfilePhotoModal
          isOpen={photoModalOpen}
          initialStatus={photoState}
          onClose={() => setPhotoModalOpen(false)}
          onUpdated={setPhotoState}
        />
      )}
    </div>
  )
}
