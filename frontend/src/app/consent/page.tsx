'use client'

import { logoutPortal } from '@/core/security/logout'
import { useState, useEffect } from 'react'
import Link from 'next/link'
import { useRouter } from 'next/navigation'
import PortalHeader from '@/components/portal/PortalHeader'
import PortalFooter from '@/components/portal/PortalFooter'
import styles from './consent.module.css'
import { ROLE_DASHBOARD_MAP } from '@/core/security/routeConfig'
import { Role } from '@/core/constants/roles'
import {
  ShieldCheck,
  MapPin,
  ArrowRight,
  LogOut,
  AlertCircle,
  UserCheck,
  BookOpen,
  CalendarCheck,
  Loader2,
  ExternalLink,
} from 'lucide-react'

export default function ConsentPage() {
  const router = useRouter()
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [userRole, setUserRole] = useState<Role | null>(null)
  const [profilePhotoRequired, setProfilePhotoRequired] = useState(false)
  const [currentVersion, setCurrentVersion] = useState('2026-12-23')
  const [checking, setChecking] = useState(true)

  useEffect(() => {
    async function verifyStatus() {
      try {
        const [profileRes, statusRes] = await Promise.all([
          fetch('/api/auth/profile'),
          fetch('/api/consent/status'),
        ])

        if (!profileRes.ok) {
          router.replace('/login')
          return
        }

        const profileData = await profileRes.json()
        const needsPhoto = Boolean(profileData?.profile_photo?.required)
        const role = profileData.role as Role
        setUserRole(role)
        setProfilePhotoRequired(needsPhoto)

        const dest = needsPhoto
          ? '/profile-photo'
          : role
            ? ROLE_DASHBOARD_MAP[role] || '/dashboard/student'
            : '/dashboard/student'

        if (statusRes.ok) {
          const statusData = await statusRes.json()
          if (statusData.currentVersion) {
            setCurrentVersion(statusData.currentVersion)
          }

          if (statusData.accepted) {
            router.replace(dest)
            return
          }
        }

        router.prefetch(dest)
      } catch {
        console.error('Failed to verify consent status')
      } finally {
        setChecking(false)
      }
    }

    verifyStatus()
  }, [router])

  const handleAccept = async () => {
    setLoading(true)
    setError(null)

    try {
      const response = await fetch('/api/consent/accept', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ policy_version: currentVersion }),
      })

      if (!response.ok) {
        const data = await response.json().catch(() => ({}))
        throw new Error(data.message || 'Failed to record consent. Please try again.')
      }

      const dest = profilePhotoRequired
        ? '/profile-photo'
        : userRole
          ? ROLE_DASHBOARD_MAP[userRole] || '/dashboard/student'
          : '/dashboard/student'
      router.replace(dest)
    } catch (err: unknown) {
      setError((err instanceof Error ? err.message : '') || 'An error occurred during submission.')
      setLoading(false)
    }
  }

  const handleSignOut = async () => {
    await logoutPortal()
  }

  if (checking) {
    return (
      <div className={styles.pageWrapper}>
        <PortalHeader variant="none" />
        <main className={styles.loadingContainer}>
          <div className={styles.spinner} />
          <p className={styles.loadingText}>Checking consent status…</p>
        </main>
        <PortalFooter />
      </div>
    )
  }

  return (
    <div className={styles.pageWrapper}>
      <PortalHeader
        variant="none"
        rightAction={
          <button
            type="button"
            onClick={handleSignOut}
            disabled={loading}
            className="text-xs font-medium px-3 py-1.5 border border-[color:var(--portal-strong-border,#e2e8f0)] hover:bg-[color:var(--portal-info-bg,#f1f5f9)] hover:text-[color:var(--portal-brand-text,#0f172a)] text-[color:var(--portal-info-text,#475569)] rounded-lg transition-colors flex items-center gap-1.5"
          >
            <LogOut size={13} />
            <span>Sign Out</span>
          </button>
        }
      />

      <main className={styles.mainContent}>
        <section className={styles.card} aria-labelledby="consent-title">
          <header className={styles.cardHeader}>
            <div className={styles.headerTop}>
              <div className={styles.shieldEmblem} aria-hidden="true">
                <ShieldCheck size={20} />
              </div>
              <span className={styles.versionBadge}>Policy {currentVersion}</span>
            </div>
            <h1 id="consent-title" className={styles.title}>Privacy &amp; Terms Consent</h1>
            <p className={styles.subtitle}>
              Confirm you agree to continue to the FYIMP Portal.
            </p>
          </header>

          <div className={styles.cardBody}>
            <ul className={styles.pointsList}>
              <li className={styles.pointItem}>
                <UserCheck size={16} className={styles.pointIcon} aria-hidden="true" />
                <span><strong>Identity:</strong> Name, register number, department, and campus scope your account.</span>
              </li>
              <li className={styles.pointItem}>
                <BookOpen size={16} className={styles.pointIcon} aria-hidden="true" />
                <span><strong>Academics:</strong> Registrations, timetables, credits, and internal assessment marks.</span>
              </li>
              <li className={styles.pointItem}>
                <CalendarCheck size={16} className={styles.pointIcon} aria-hidden="true" />
                <span><strong>Attendance:</strong> Period attendance and daily campus check-in status.</span>
              </li>
              <li className={`${styles.pointItem} ${styles.pointHighlight}`}>
                <MapPin size={16} className={styles.pointHighlightIcon} aria-hidden="true" />
                <span><strong>No GPS stored:</strong> Location checks campus boundary momentarily and is discarded immediately.</span>
              </li>
            </ul>

            <div className={styles.linksRow}>
              <span className={styles.linksPrompt}>Full documents:</span>
              <Link href="/privacy-policy" target="_blank" rel="noopener noreferrer" className={styles.docLink}>
                Privacy Policy <ExternalLink size={12} aria-hidden="true" />
              </Link>
              <span className={styles.linkDot} aria-hidden="true">·</span>
              <Link href="/terms-of-use" target="_blank" rel="noopener noreferrer" className={styles.docLink}>
                Terms of Use <ExternalLink size={12} aria-hidden="true" />
              </Link>
            </div>

            {error && (
              <div className={styles.errorAlert} role="alert">
                <AlertCircle size={16} aria-hidden="true" />
                <span>{error}</span>
              </div>
            )}

            <div className={styles.actions}>
              <button
                type="button"
                onClick={handleSignOut}
                disabled={loading}
                className={styles.declineButton}
              >
                <LogOut size={15} aria-hidden="true" />
                <span>Decline</span>
              </button>
              <button
                type="button"
                onClick={handleAccept}
                disabled={loading}
                className={styles.agreeButton}
              >
                {loading ? (
                  <>
                    <Loader2 size={16} className="animate-spin" aria-hidden="true" />
                    <span>Saving…</span>
                  </>
                ) : (
                  <>
                    <span>I Agree &amp; Continue</span>
                    <ArrowRight size={16} aria-hidden="true" />
                  </>
                )}
              </button>
            </div>

            <p className={styles.complianceNotice}>
              By continuing, your acceptance is timestamped in the institutional audit log.
            </p>
          </div>
        </section>
      </main>

      <PortalFooter />
    </div>
  )
}
