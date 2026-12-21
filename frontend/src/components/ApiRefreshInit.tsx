'use client'

import { useEffect } from 'react'
import { installGlobalFetchInterceptor } from '../core/security/refresh-coordinator'
import { clearLegacyAssessmentDrafts } from '../core/security/session-navigation'

export function ApiRefreshInit() {
  useEffect(() => {
    clearLegacyAssessmentDrafts()
    installGlobalFetchInterceptor()
  }, [])

  return null
}
