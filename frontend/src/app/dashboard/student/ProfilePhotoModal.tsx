'use client'
import ProfilePhotoCropper, { type CropHandle } from '@/components/ProfilePhotoCropper'
import photoStyles from '@/components/profile-photo.module.css'

import { useEffect, useRef, useState } from 'react'
import { useRouter } from 'next/navigation'
import { AlertCircle, Crop, Camera, CheckCircle2, Loader2, RefreshCw, Trash2, UserCircle2, X } from 'lucide-react'
import {
  PROFILE_PHOTO_ACCEPT,
  ProfilePhotoStatus,
  fetchProfilePhotoStatus,
  removeProfilePhoto,
  uploadProfilePhoto,
  validateProfilePhotoFile,
} from '@/core/profile-photo'
import styles from './student-dashboard.module.css'

interface ProfilePhotoModalProps {
  isOpen: boolean
  initialStatus: ProfilePhotoStatus
  onClose: () => void
  onUpdated: (next: ProfilePhotoStatus) => void
}

export default function ProfilePhotoModal({
  isOpen,
  initialStatus,
  onClose,
  onUpdated,
}: ProfilePhotoModalProps) {
  const router = useRouter()
  const cropRef = useRef<CropHandle>(null)
  const fileInputRef = useRef<HTMLInputElement | null>(null)

  const [currentUrl, setCurrentUrl] = useState<string | null>(initialStatus.photoUrl)
  const [editingCurrent, setEditingCurrent] = useState<string | null>(null)
  const [previewUrl, setPreviewUrl] = useState<string | null>(null)
  const [uploading, setUploading] = useState(false)
  const [uploadProgress, setUploadProgress] = useState(0)
  const [removing, setRemoving] = useState(false)
  const [confirmRemove, setConfirmRemove] = useState(false)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    setCurrentUrl(initialStatus.photoUrl)
  }, [initialStatus.photoUrl])

  useEffect(() => {
    if (!isOpen) return
    const controller = new AbortController()
    fetchProfilePhotoStatus(controller.signal)
      .then((res) => {
        if (res.redirectTo) {
          router.replace(res.redirectTo)
          return
        }
        if (res.status) {
          setCurrentUrl(res.status.photoUrl)
          onUpdated(res.status)
        }
      })
      .catch(() => {})
    return () => controller.abort()
  }, [isOpen, onUpdated, router])

  useEffect(() => {
    return () => {
      if (previewUrl) URL.revokeObjectURL(previewUrl)
    }
  }, [previewUrl])

  const cropSource = previewUrl || editingCurrent
  if (!isOpen) return null

  function handleFileChange(event: React.ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0] || null
    event.target.value = ''
    if (!file) return

    const validation = validateProfilePhotoFile(file)
    if (!validation.ok) {
      setError(validation.error)
      return
    }
    setError(null)
    setConfirmRemove(false)
    setEditingCurrent(null)
    setPreviewUrl(URL.createObjectURL(file))
  }

  async function handleSave() {
    if (!cropSource || uploading || removing) return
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
      if (!result.ok || !result.status) {
        setError(result.error || 'Failed to update profile photo.')
        setUploading(false)
        return
      }
      setPreviewUrl(null)
      setEditingCurrent(null)
      setCurrentUrl(result.status.photoUrl)
      onUpdated(result.status)
      setUploading(false)
      onClose()
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to update profile photo.')
      setUploading(false)
    }
  }

  async function handleConfirmRemove() {
    if (uploading || removing) return
    setRemoving(true)
    setError(null)
    try {
      const result = await removeProfilePhoto()
      if (!result.ok) {
        if (result.redirectTo) {
          router.replace(result.redirectTo)
          return
        }
        setError(result.error || 'Unable to remove profile photo.')
        setRemoving(false)
        return
      }
      router.replace('/profile-photo')
    } catch {
      setError('Unable to remove profile photo. Please try again.')
      setRemoving(false)
    }
  }



  return (
    <div className={styles.photoModalOverlay} role="dialog" aria-modal="true" aria-labelledby="manage-photo-title">
      <div className={styles.photoModalCard}>
        <div className={styles.photoModalHeader}>
          <div className={styles.photoModalTitleWrap}>
            <Camera size={18} />
            <h2 id="manage-photo-title" className={styles.photoModalTitle}>{cropSource ? 'Crop photo' : 'Profile Photo'}</h2>
          </div>
          <button
            type="button"
            className={styles.photoModalCloseBtn}
            onClick={onClose}
            disabled={uploading || removing}
            aria-label="Close profile photo dialog"
          >
            <X size={18} />
          </button>
        </div>

        <div className={styles.photoModalBody}>
          {cropSource ? (
            <ProfilePhotoCropper key={cropSource} src={cropSource} cropRef={cropRef} disabled={uploading || removing} />
          ) : (
            <div className={styles.photoModalPreviewRing}>
              {currentUrl ? (
                <img src={currentUrl} alt="Student profile photo" className={photoStyles.avatar} />
              ) : (
                <UserCircle2 size={64} strokeWidth={1.4} color="#64748b" />
              )}
            </div>
          )}

          {!cropSource && (<p className={styles.photoModalHint}>
            JPEG, PNG, or WebP up to 5 MB (recommended under 4.5 MB).
          </p>)}

          {uploading && (
            <div className={styles.photoModalProgressWrap}>
              <div className={styles.photoModalProgressTrack}>
                <div className={styles.photoModalProgressFill} style={{ width: `${uploadProgress}%` }} />
              </div>
              <span className={styles.photoModalProgressText}>Uploading… {uploadProgress}%</span>
            </div>
          )}

          {error && (
            <div className={styles.photoModalError} role="alert">
              <AlertCircle size={16} style={{ flexShrink: 0, marginTop: '2px' }} />
              <span>{error}</span>
            </div>
          )}

          <input
            ref={fileInputRef}
            type="file"
            accept={PROFILE_PHOTO_ACCEPT}
            style={{ display: 'none' }}
            onChange={handleFileChange}
            aria-label="Select replacement profile photo"
          />

          <div className={styles.photoModalActions}>
            {currentUrl && !cropSource && !confirmRemove && (
              <button type="button" className={styles.photoModalPrimaryBtn}
                onClick={() => { setError(null); setEditingCurrent(currentUrl) }}>
                <Crop size={16} /> Crop current photo
              </button>
            )}
            {cropSource && (
              <button
                type="button"
                className={styles.photoModalPrimaryBtn}
                onClick={handleSave}
                disabled={uploading || removing}
              >
                {uploading ? (
                  <>
                    <Loader2 size={15} className="animate-spin" />
                    Saving…
                  </>
                ) : (
                  <>
                    <CheckCircle2 size={15} />
                    Save crop
                  </>
                )}
              </button>
            )}

            <button
              type="button"
              className={styles.photoModalSecondaryBtn}
              onClick={() => fileInputRef.current?.click()}
              disabled={uploading || removing}
            >
              <RefreshCw size={15} />
              {cropSource ? 'Choose Different Photo' : 'Replace Photo'}
            </button>

            {cropSource ? (
              <button type="button" className={styles.photoModalSecondaryBtn} disabled={uploading}
                onClick={() => { setEditingCurrent(null); setPreviewUrl(null); setError(null) }}>
                Cancel edit
              </button>
            ) : !confirmRemove ? (
              <button
                type="button"
                className={styles.photoModalDangerBtn}
                onClick={() => setConfirmRemove(true)}
                disabled={uploading || removing}
              >
                <Trash2 size={15} />
                Remove Photo
              </button>
            ) : (
              <div className={styles.photoModalConfirmRow}>
                <span className={styles.photoModalConfirmText}>
                  Removing your photo will require uploading a new one before accessing the dashboard.
                </span>
                <div className={styles.photoModalConfirmBtns}>
                  <button
                    type="button"
                    className={styles.photoModalSecondaryBtn}
                    onClick={() => setConfirmRemove(false)}
                    disabled={removing}
                  >
                    Cancel
                  </button>
                  <button
                    type="button"
                    className={styles.photoModalDangerSolidBtn}
                    onClick={handleConfirmRemove}
                    disabled={removing}
                  >
                    {removing ? 'Removing…' : 'Confirm Remove'}
                  </button>
                </div>
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  )
}
