'use client'

import { useEffect } from 'react'
import { Check as UiCheck, X as UiX } from 'lucide-react'

/**
 * Non-blocking accessible success confirmation.
 * Uses role="status" and aria-live="polite" so assistive technology announces
 * updates without stealing keyboard focus from the user's active workflow.
 */
export default function SuccessStatusToast({
  message,
  onClose,
  overlayClassName,
  contentClassName,
  iconClassName,
  textClassName,
  closeClassName,
}: {
  message: string
  onClose: () => void
  overlayClassName?: string
  contentClassName?: string
  iconClassName?: string
  textClassName?: string
  closeClassName?: string
}) {
  useEffect(() => {
    if (!message) return
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') onClose()
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [message, onClose])

  if (!message) return null

  return (
    <div
      className={overlayClassName}
      role="status"
      aria-live="polite"
      aria-atomic="true"
      style={{ pointerEvents: 'none' }}
    >
      <div className={contentClassName} style={{ pointerEvents: 'auto' }}>
        <div className={iconClassName}>
          <UiCheck size="1em" aria-hidden="true" className="inline-block shrink-0 align-[-0.125em]" />
        </div>
        <p className={textClassName}>{message}</p>
        <button
          type="button"
          className={closeClassName}
          onClick={onClose}
          aria-label="Dismiss notification"
        >
          <UiX size="1em" aria-hidden="true" className="inline-block shrink-0 align-[-0.125em]" />
        </button>
      </div>
    </div>
  )
}
