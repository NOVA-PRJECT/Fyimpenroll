import type { Metadata } from 'next'
import { OG_IMAGE, SITE_NAME } from '@/core/constants/site'

export const metadata: Metadata = {
  title: 'Install App',
  description: 'Install the FYIMP Portal web app on your phone or desktop for quick campus access.',
  alternates: { canonical: '/install' },
  openGraph: {
    type: 'website',
    siteName: SITE_NAME,
    url: '/install',
    title: `Install App · ${SITE_NAME}`,
    description: 'Install the FYIMP Portal web app on your phone or desktop for quick campus access.',
    images: [OG_IMAGE],
  },
  twitter: {
    card: 'summary_large_image',
    title: `Install App · ${SITE_NAME}`,
    description: 'Install the FYIMP Portal web app on your phone or desktop for quick campus access.',
    images: [OG_IMAGE.url],
  },
}

export default function InstallLayout({ children }: { children: React.ReactNode }) {
  return children
}
