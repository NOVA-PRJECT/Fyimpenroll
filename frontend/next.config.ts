import type { NextConfig } from "next";
import path from 'node:path'

const backendUrl = process.env.BACKEND_URL || 'http://127.0.0.1:4000'
if (process.env.NODE_ENV === 'production') {
  for (const value of [backendUrl, process.env.NEXT_PUBLIC_SUPABASE_URL]) {
    if (!value) throw new Error('Missing production service URL')
    const url = new URL(value)
    const localTest = process.env.FYIMP_LOOPBACK_TEST === '1' &&
      url.protocol === 'http:' && url.hostname === '127.0.0.1' && value === backendUrl
    if ((url.protocol !== 'https:' && !localTest) || url.username || url.password) {
      throw new Error('Production services require HTTPS URLs without credentials')
    }
  }
}

const nextConfig: NextConfig = {
  turbopack: { root: path.resolve(__dirname, '..') },
  outputFileTracingRoot: path.resolve(__dirname, '..'),
  async rewrites() {
    return [
      {
        source: '/api/:path*',
        destination: `${backendUrl}/api/:path*`,
      },
    ]
  },
  async headers() {
    return [
      {
        source: '/sw.js',
        headers: [
          { key: 'Content-Type', value: 'application/javascript; charset=utf-8' },
          { key: 'Cache-Control', value: 'no-cache, no-store, must-revalidate' },
          { key: 'Service-Worker-Allowed', value: '/' },
        ],
      },
      {
        source: '/',
        headers: [
          {
            key: 'Cache-Control',
            value: 'no-store, must-revalidate',
          },
        ],
      },
      {
        source: '/login',
        headers: [
          {
            key: 'Cache-Control',
            value: 'no-store, must-revalidate',
          },
        ],
      },
      {
        source: '/dashboard/:path*',
        headers: [
          {
            key: 'Cache-Control',
            value: 'no-store, must-revalidate',
          },
        ],
      },
      {
        source: '/:path*',
        headers: [
          {
            key: 'X-Frame-Options',
            value: 'DENY',
          },
          {
            key: 'Referrer-Policy',
            value: 'strict-origin-when-cross-origin',
          },
          {
            key: 'X-Content-Type-Options',
            value: 'nosniff',
          },
          {
            key: 'Strict-Transport-Security',
            value: 'max-age=31536000; includeSubDomains; preload',
          },
          {
            key: 'Permissions-Policy',
            value: 'camera=(), microphone=(), geolocation=(self)',
          },
        ],
      },
    ];
  },
};

export default nextConfig;
