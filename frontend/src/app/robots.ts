import type { MetadataRoute } from 'next'
import { SITE_ORIGIN } from '@/core/constants/site'

export default function robots(): MetadataRoute.Robots {
  return {
    rules: [
      {
        userAgent: '*',
        allow: ['/', '/login', '/install', '/privacy-policy', '/terms-of-use'],
        disallow: [
          '/dashboard/',
          '/api/',
          '/consent',
          '/change-password',
          '/profile-photo',
          '/reset-password',
          '/service-unavailable',
        ],
      },
    ],
    sitemap: `${SITE_ORIGIN}/sitemap.xml`,
  }
}
