'use client'
import ProfilePhotoCropper, { type CropHandle } from '@/components/ProfilePhotoCropper'

import { useEffect, useRef, useState } from 'react'
import { useRouter } from 'next/navigation'
import { AlertCircle, Camera, CheckCircle2, Loader2, LogOut, RefreshCw, Upload, UserCircle2 } from 'lucide-react'
import PortalHeader from '@/components/portal/PortalHeader'
import PortalFooter from '@/components/portal/PortalFooter'
import LoadingState from '@/components/LoadingState'
import { logoutPortal } from '@/core/security/logout'
import { useBfcacheGuard } from '@/core/hooks/useBfcacheGuard'
import {
  PROFILE_PHOTO_ACCEPT,
  fetchProfilePhotoStatus,
  uploadProfilePhoto,
  validateProfilePhotoFile,
} from '@/core/profile-photo'
import styles from './profile-photo.module.css'

export default function ProfilePhotoOnboardingPage() {
  useBfcacheGuard()
  const router = useRouter()
  const cropRef = useRef<CropHandle>(null)
  const fileInputRef = useRef<HTMLInputElement | null>(null)

  const [checking, setChecking] = useState(true)
  const [statusError, setStatusError] = useState<string | null>(null)
  const [selectedFile, setSelectedFile] = useState<File | null>(null)
  const [previewUrl, setPreviewUrl] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [uploading, setUploading] = useState(false)
  const [uploadProgress, setUploadProgress] = useState(0)
  const [loggingOut, setLoggingOut] = useState(false)
  const [retryCount, setRetryCount] = useState(0)

  useEffect(() => {
    const controller = new AbortController()
    let active = true

    async function checkStatus() {
      setChecking(true)
      setStatusError(null)
      try {
        const result = await fetchProfilePhotoStatus(controller.signal)
        if (!active) return

        if (result.redirectTo) {
          router.replace(result.redirectTo)
          return
        }
        if (result.error || !result.status) {
          setStatusError(result.error || 'Unable to verify your profile status.')
          return
        }
        if (!result.status.eligible || result.status.completed || !result.status.required) {
          router.replace('/dashboard/student')
          return
        }
      } catch {
        if (active && !controller.signal.aborted) {
          setStatusError('Unable to reach the portal server. Please retry.')
        }
      } finally {
        if (active && !controller.signal.aborted) {
          setChecking(false)
        }
      }
    }

    checkStatus()
    return () => {
      active = false
      controller.abort()
    }
  }, [router, retryCount])

  useEffect(() => {
    return () => {
      if (previewUrl) URL.revokeObjectURL(previewUrl)
    }
  }, [previewUrl])

  function handleSelectFile(event: React.ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0] || null
    event.target.value = ''
    if (!file) return

    const validation = validateProfilePhotoFile(file)
    if (!validation.ok) {
      setError(validation.error)
      return
    }

    setError(null)
    setSelectedFile(file)
    setPreviewUrl(URL.createObjectURL(file))
  }

  async function handleSaveAndContinue() {
    if (!selectedFile || uploading) return
    const validation = validateProfilePhotoFile(selectedFile)
    if (!validation.ok) {
      setError(validation.error)
      return
    }

    setUploading(true)
    setUploadProgress(0)
    setError(null)

    try {
      if (!cropRef.current) throw new Error('Choose a photo to continue.')
      const result = await uploadProfilePhoto(await cropRef.current.file(), setUploadProgress)
      if (result.redirectTo) {
        router.replace(result.redirectTo)
        return
      }
      if (!result.ok) {
        setError(result.error || 'Upload failed. Please try again.')
        setUploading(false)
        return
      }
      router.replace('/dashboard/student')
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Upload failed. Please try again.')
      setUploading(false)
    }
  }

  async function handleSignOut() {
    if (loggingOut || uploading) return
    setLoggingOut(true)
    await logoutPortal()
  }

  if (checking) {
    return (
      <div className={styles.pageWrapper}>
        <PortalHeader variant="none" />
        <main className={styles.mainContent}>
          <LoadingState message="Checking your profile completion status…" />
        </main>
        <PortalFooter />
      </div>
    )
  }

  if (statusError) {
    return (
      <div className={styles.pageWrapper}>
        <PortalHeader variant="none" />
        <main className={styles.mainContent}>
          <section className={styles.card}>
            <div className={styles.cardHeader}>
              <span className={styles.badge}>Profile Setup</span>
              <h1 className={styles.title}>Complete Your Profile Photo</h1>
            </div>
            <div className={styles.cardBody}>
              <div className={styles.errorBox} role="alert">
                <AlertCircle size={18} />
                <span>{statusError}</span>
              </div>
              <button
                type="button"
                className={styles.primaryBtn}
                onClick={() => setRetryCount((c) => c + 1)}
              >
                <RefreshCw size={16} />
                Retry Status Check
              </button>
            </div>
            <div className={styles.cardFooter}>
              <span>Need to switch accounts?</span>
              <button type="button" className={styles.signOutBtn} onClick={handleSignOut} disabled={loggingOut}>
                <LogOut size={14} />
                {loggingOut ? 'Signing out…' : 'Sign Out'}
              </button>
            </div>
          </section>
        </main>
        <PortalFooter />
      </div>
    )
  }

  return (
    <div className={styles.pageWrapper}>
      <PortalHeader variant="none" />
      <main className={styles.mainContent}>
        <section className={styles.card} aria-labelledby="profile-photo-heading">
          <div className={styles.cardHeader}>
            <span className={styles.badge}>
              <Camera size={13} />
              Required Step
            </span>
            <h1 id="profile-photo-heading" className={styles.title}>
              Add Your Profile Photo
            </h1>
            <p className={styles.subtitle}>
              Adding a clear profile photo is required to complete your FYIMP student profile before accessing your dashboard.
            </p>
          </div>

          <div className={styles.cardBody}>
            {previewUrl ? (
              <ProfilePhotoCropper key={previewUrl} src={previewUrl} cropRef={cropRef} disabled={uploading} />
            ) : (
              <div className={styles.previewRing}>
                <div className={styles.placeholder}>
                  <UserCircle2 size={56} strokeWidth={1.4} />
                  <span>No photo selected</span>
                </div>
              </div>
            )}

            {selectedFile && (
              <div className={styles.fileMeta}>
                {selectedFile.name} ({(selectedFile.size / (1024 * 1024)).toFixed(2)} MB)
              </div>
            )}

            <div className={styles.guidelines}>
              <p className={styles.guidelinesTitle}>Photo Guidelines</p>
              <ul className={styles.guidelinesList}>
                <li>Accepted formats: JPEG, PNG, or WebP.</li>
                <li>Maximum file size: 5 MB (recommended under 4.5 MB).</li>
                <li>Use a clear, recent front-facing photo of yourself.</li>
              </ul>
            </div>

            {uploading && (
              <div className={styles.progressWrap} aria-live="polite">
                <div className={styles.progressBarTrack}>
                  <div className={styles.progressBarFill} style={{ width: `${uploadProgress}%` }} />
                </div>
                <span className={styles.progressLabel}>Uploading profile photo… {uploadProgress}%</span>
              </div>
            )}

            {error && (
              <div className={styles.errorBox} role="alert">
                <AlertCircle size={18} style={{ flexShrink: 0, marginTop: '2px' }} />
                <span>{error}</span>
              </div>
            )}

            <input
              ref={fileInputRef}
              type="file"
              accept={PROFILE_PHOTO_ACCEPT}
              className={styles.hiddenInput}
              onChange={handleSelectFile}
              aria-label="Choose profile photo"
            />

            <div className={styles.actions}>
              <button
                type="button"
                className={styles.secondaryBtn}
                onClick={() => fileInputRef.current?.click()}
                disabled={uploading}
              >
                {selectedFile ? <RefreshCw size={16} /> : <Upload size={16} />}
                {selectedFile ? 'Change or Retake Photo' : 'Upload Photo'}
              </button>

              <button
                type="button"
                className={styles.primaryBtn}
                onClick={handleSaveAndContinue}
                disabled={!selectedFile || uploading}
              >
                {uploading ? (
                  <>
                    <Loader2 size={16} className="animate-spin" />
                    Saving Photo…
                  </>
                ) : (
                  <>
                    <CheckCircle2 size={16} />
                    Save and Continue
                  </>
                )}
              </button>
            </div>
          </div>

          <div className={styles.cardFooter}>
            <span>Your photo is stored privately and visible only to authorized portal services.</span>
            <button
              type="button"
              className={styles.signOutBtn}
              onClick={handleSignOut}
              disabled={loggingOut || uploading}
            >
              <LogOut size={14} />
              {loggingOut ? 'Signing out…' : 'Sign Out'}
            </button>
          </div>
        </section>
      </main>
      <PortalFooter />
    </div>
  )
}
