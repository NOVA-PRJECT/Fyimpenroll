import { THEME_KEY, THEME_POSITION_KEY } from '../theme/preferences'
import { INSTALL_REMINDER_DISMISSED_KEY, INSTALL_REMINDER_LAST_SHOWN_KEY } from '../pwa/install-reminder'

// Older releases stored assessment drafts under the persistent timetable prefix.
const legacyPromptPrefix = 'fyimp:rules:assessment:'
export function clearLegacyAssessmentDrafts() {
  try {
    for (const key of Object.keys(localStorage)) {
      if (key.startsWith(legacyPromptPrefix)) localStorage.removeItem(key)
    }
  } catch { /* Storage may be disabled. Never read or restore these drafts. */ }
}

/** Clear session data while keeping browser preferences and director rules. */
export function clearSessionStorage() {
  if (typeof window !== 'undefined') window.dispatchEvent(new Event('fyimp:session-cleared'))
  sessionStorage.clear()
  for (const key of Object.keys(localStorage)) {
    if (key.startsWith(legacyPromptPrefix)) localStorage.removeItem(key)
    else if (!key.startsWith('fyimp:rules:') && key !== THEME_KEY && key !== THEME_POSITION_KEY && key !== INSTALL_REMINDER_DISMISSED_KEY && key !== INSTALL_REMINDER_LAST_SHOWN_KEY) localStorage.removeItem(key)
  }
}

/** A full reload prevents the previous account's in-memory UI from being reused. */
export function navigateAfterSessionChange(destination: string) {
  const target = new URL(destination, window.location.origin)
  if (target.origin !== window.location.origin) throw new Error('Invalid portal destination')
  window.location.assign(target.href)
}
