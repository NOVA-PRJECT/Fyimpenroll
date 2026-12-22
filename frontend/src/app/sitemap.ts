import type { MetadataRoute } from 'next'
import { SITE_ORIGIN } from '@/core/constants/site'

export default function sitemap(): MetadataRoute.Sitemap {
  return [
    { url: `${SITE_ORIGIN}/`, changeFrequency: 'weekly', priority: 1 },
    { url: `${SITE_ORIGIN}/login`, changeFrequency: 'monthly', priority: 0.8 },
    { url: `${SITE_ORIGIN}/install`, changeFrequency: 'monthly', priority: 0.6 },
    { url: `${SITE_ORIGIN}/privacy-policy`, changeFrequency: 'yearly', priority: 0.5 },
    { url: `${SITE_ORIGIN}/terms-of-use`, changeFrequency: 'yearly', priority: 0.5 },
  ]
}
