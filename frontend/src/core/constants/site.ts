const DEFAULT_SITE_URL = 'https://fyimpenroll.vercel.app'

function resolveSiteUrl(): URL {
  const configured = process.env.NEXT_PUBLIC_SITE_URL?.trim()
  const raw = configured || DEFAULT_SITE_URL
  const parsed = new URL(raw)
  if (parsed.username || parsed.password) {
    throw new Error('NEXT_PUBLIC_SITE_URL must not contain credentials')
  }
  if (process.env.NODE_ENV === 'production' && configured && parsed.protocol !== 'https:') {
    const loopbackTest = process.env.FYIMP_LOOPBACK_TEST === '1' && parsed.hostname === '127.0.0.1'
    if (!loopbackTest) {
      throw new Error('NEXT_PUBLIC_SITE_URL must use HTTPS in production')
    }
  }
  return parsed
}

export const SITE_URL = resolveSiteUrl()
export const SITE_ORIGIN = SITE_URL.origin
export const SITE_NAME = 'FYIMP Portal'
export const SITE_TITLE = 'FYIMP Portal — Kannur University'
export const SITE_DESCRIPTION =
  'Five-Year Integrated Masters Programme portal for Kannur University, Mangattuparamba — course registration, timetables, attendance, and academic progress.'

export const OG_IMAGE = {
  url: '/og-image.png',
  width: 1200,
  height: 630,
  type: 'image/png',
  alt: 'FYIMP PORTAL — KANNUR UNIVERSITY Mangattuparamba',
} as const
