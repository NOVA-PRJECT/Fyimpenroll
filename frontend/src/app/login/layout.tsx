import type { Metadata } from 'next'
import { OG_IMAGE, SITE_NAME } from '@/core/constants/site'

export const metadata: Metadata = {
  title: 'Sign In',
  description: 'Sign in to the FYIMP Portal for Kannur University, Mangattuparamba.',
  alternates: { canonical: '/login' },
  openGraph: {
    type: 'website',
    siteName: SITE_NAME,
    url: '/login',
    title: `Sign In · ${SITE_NAME}`,
    description: 'Sign in to the FYIMP Portal for Kannur University, Mangattuparamba.',
    images: [OG_IMAGE],
  },
  twitter: {
    card: 'summary_large_image',
    title: `Sign In · ${SITE_NAME}`,
    description: 'Sign in to the FYIMP Portal for Kannur University, Mangattuparamba.',
    images: [OG_IMAGE.url],
  },
}

export default function LoginLayout({ children }: { children: React.ReactNode }) {
  return children
}
