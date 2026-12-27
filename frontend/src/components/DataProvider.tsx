'use client'
import { useEffect, useRef, useState } from 'react'
import { usePathname } from 'next/navigation'
import { QueryClientProvider } from '@tanstack/react-query'
import { bindDataScope, cachedDataFetch, clearDataCache, currentDataScope, dataClient, revalidateVisibleData } from '@/core/data-cache'
import { installGlobalFetchInterceptor, invalidateRefreshSession, registerDataTransport } from '@/core/security/refresh-coordinator'
import { installSessionBroadcast } from '@/core/security/session-identity'
let installed = false

const isProtectedPath = (path: string) => /^\/(dashboard|change-password)(\/|$)/.test(path)

export default function DataProvider({ children, initialDataScope }: { children: React.ReactNode; initialDataScope?: string }) {
  const pathname = usePathname()
  const seededInitialScope = useRef(false)
  const isBrowser = typeof window !== 'undefined'
  const initialProtectedScope =
    !seededInitialScope.current &&
    typeof initialDataScope === 'string' &&
    initialDataScope.length > 0 &&
    isProtectedPath(pathname) &&
    (!isBrowser || currentDataScope() === 'session')
      ? initialDataScope
      : null
  // Only bind module-level cache scope in the browser; never mutate shared state during Node SSR.
  if (isBrowser && initialProtectedScope) {
    seededInitialScope.current = true
    bindDataScope(initialProtectedScope)
  }
  const [verifiedScope, setVerifiedScope] = useState<string | null>(initialProtectedScope)
  const [checking, setChecking] = useState(false)
  const [error, setError] = useState(false)
  // Install before children mount; their first effects must use the same transport.
  if (typeof window !== 'undefined' && !installed) {
    registerDataTransport(cachedDataFetch)
    window.addEventListener('fyimp:session-cleared', clearDataCache)
    installGlobalFetchInterceptor()
    installed = true
  }
  useEffect(() => {
    let active = true
    let pending: Promise<void> | undefined
    let pendingReconnect = false
    let missedReconnectWhileHidden = false
    const protectedPage = () => isProtectedPath(window.location.pathname)
    const resetVerified = () => {
      if (!active) return
      setVerifiedScope(null)
      setError(false)
      setChecking(false)
    }
    const changed = () => {
      invalidateRefreshSession()
      clearDataCache()
      if (active) setVerifiedScope(null)
      // A reload also discards component-local data belonging to the old account.
      if (protectedPage()) { document.documentElement.style.visibility = 'hidden'; window.location.reload() }
    }
    const verify = (reason: 'initial' | 'reconnect' = 'initial'): Promise<void> => {
      if (!protectedPage()) {
        if (active && currentDataScope() === 'session') setVerifiedScope(null)
        return Promise.resolve()
      }
      if (reason === 'reconnect') {
        pendingReconnect = true
      }
      if (pending) return pending

      let triggeredReconnect = false
      const run = (async () => {
        setChecking(true)
        try {
          const response = await fetch('/api/auth/session', { cache: 'no-store' })
          if (response.status === 401) {
            invalidateRefreshSession()
            clearDataCache()
            if (active) setVerifiedScope(null)
            window.location.replace('/login')
            return
          }
          if (!response.ok) throw new Error('Session verification unavailable')
          const identity = await response.json()
          if (typeof identity.dataScope !== 'string' || !identity.dataScope) throw new Error('Session scope missing')
          if (!active) return
          const previous = currentDataScope()
          if (previous !== 'session' && previous !== identity.dataScope) { changed(); return }
          bindDataScope(identity.dataScope)
          setVerifiedScope(identity.dataScope); setError(false); setChecking(false)

          if (reason === 'reconnect' || pendingReconnect) {
            pendingReconnect = false
            await revalidateVisibleData()
          }
        } catch {
          if (active) { setError(true); setChecking(true) }
        }
      })().finally(() => {
        triggeredReconnect = active && pendingReconnect && reason !== 'reconnect'
        pending = undefined
        pendingReconnect = false
        if (triggeredReconnect) void verify('reconnect')
      })
      pending = run
      return run
    }
    const onVisibility = () => {
      if (document.visibilityState !== 'hidden' && missedReconnectWhileHidden) {
        missedReconnectWhileHidden = false
        void revalidateVisibleData()
      }
    }
    const onOnline = () => {
      if (document.visibilityState === 'hidden') {
        missedReconnectWhileHidden = true
        return
      }
      void verify('reconnect')
    }
    const uninstall = installSessionBroadcast(changed)
    window.addEventListener('fyimp:identity-changed', changed)
    window.addEventListener('fyimp:session-cleared', resetVerified)
    window.addEventListener('fyimp:account-transition', resetVerified)
    window.addEventListener('online', onOnline)
    document.addEventListener('visibilitychange', onVisibility)
    if (!protectedPage()) {
      if (currentDataScope() === 'session') setVerifiedScope(null)
    } else if (currentDataScope() === 'session') {
      void verify('initial')
    }
    return () => {
      active = false; uninstall()
      window.removeEventListener('fyimp:identity-changed', changed)
      window.removeEventListener('fyimp:session-cleared', resetVerified)
      window.removeEventListener('fyimp:account-transition', resetVerified)
      window.removeEventListener('online', onOnline)
      document.removeEventListener('visibilitychange', onVisibility)
    }
  }, [pathname])
  const isProtected = isProtectedPath(pathname)
  const isVerified = verifiedScope !== null && (!isBrowser || (currentDataScope() !== 'session' && currentDataScope() === verifiedScope))
  return <QueryClientProvider client={dataClient}>
    {error && <p role="alert">Could not verify your session. Reconnect or reload to continue.</p>}
    {(!isProtected || isVerified) && <div style={checking ? { visibility: 'hidden' } : undefined} inert={checking || undefined} aria-hidden={checking || undefined}>{children}</div>}
  </QueryClientProvider>
}
