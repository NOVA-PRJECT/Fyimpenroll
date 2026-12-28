import type { Metadata } from 'next'
import DashboardRoleLayout from '@/components/DashboardRoleLayout'

export const metadata: Metadata = {
  robots: { index: false, follow: false },
}

// Proxy verifies role, password requirements and consent before dashboard entry.
export const dynamic = 'force-dynamic'

export default function DashboardRootLayout({ children }: { children: React.ReactNode }) {
  return <div style={{ minHeight: '100vh', display: 'flex', flexDirection: 'column' }}>
    <div style={{ flex: 1, display: 'flex', flexDirection: 'column' }}>
      <DashboardRoleLayout>{children}</DashboardRoleLayout>
    </div>
  </div>
}
