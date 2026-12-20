import { useSyncExternalStore } from 'react'
const router = { push: navigate, replace: navigate, refresh: () => location.reload() }
export function useRouter() { return router }
export function usePathname() {
  return useSyncExternalStore(callback => {
    window.addEventListener('popstate', callback)
    return () => window.removeEventListener('popstate', callback)
  }, () => window.location.pathname)
}
export function navigate(path: string) {
  history.pushState(null, '', path)
  window.dispatchEvent(new PopStateEvent('popstate'))
}
