import type { NextConfig } from 'next'

// Get allowed origins from environment or use defaults
const getAllowedOrigins = () => {
  const origins = process.env.ALLOWED_ORIGINS
  if (origins) {
    return origins.split(',').map(o => o.trim())
  }
  // Default origins for development
  if (process.env.NODE_ENV !== 'production') {
    return ['http://localhost:3000', 'http://127.0.0.1:3000']
  }
  // In production, require explicit configuration
  return []
}

const nextConfig: NextConfig = {
  // A second instance from the same folder (the disaster-recovery drill) builds into its own directory.
  distDir: process.env.NEXT_DIST_DIR || '.next',
  reactCompiler: true,
  output: 'standalone',
  // Live camera video (edge HLS uploads) is runtime data, never part of the build.
  outputFileTracingExcludes: { '*': ['.edge-hls/**'] },
  experimental: {
    serverActions: {
      bodySizeLimit: '2mb',
    },
  },
  images: {
    remotePatterns: [
      // Azure Blob Storage
      { protocol: 'https', hostname: '*.blob.core.windows.net' },
      // AWS S3
      { protocol: 'https', hostname: '*.s3.amazonaws.com' },
      { protocol: 'https', hostname: '*.s3.*.amazonaws.com' },
      // Cloudinary
      { protocol: 'https', hostname: 'res.cloudinary.com' },
      // Google (user avatars)
      { protocol: 'https', hostname: 'lh3.googleusercontent.com' },
      // GitHub (avatars)
      { protocol: 'https', hostname: 'avatars.githubusercontent.com' },
      // Gravatar
      { protocol: 'https', hostname: '*.gravatar.com' },
    ],
  },
  async headers() {
    const corsOrigin = process.env.NODE_ENV === 'production'
      ? (process.env.NEXT_PUBLIC_APP_URL || 'https://sparking.io')
      : 'http://localhost:3000'

    return [
      {
        // Security headers for all routes. The phone app (/app) may be framed by our own pages only
        // (the workstation simulator embeds it); everything else may not be framed at all.
        source: '/:path*',
        headers: [
          { key: 'X-Frame-Options', value: 'SAMEORIGIN' },
          { key: 'X-Content-Type-Options', value: 'nosniff' },
          { key: 'Referrer-Policy', value: 'strict-origin-when-cross-origin' },
          { key: 'Permissions-Policy', value: 'camera=(), microphone=(), geolocation=(self)' },
          {
            key: 'Content-Security-Policy',
            value: [
              "default-src 'self'",
              // Development only: React's dev tooling (debug stacks) uses eval(); production builds do not.
              `script-src 'self' 'unsafe-inline'${process.env.NODE_ENV === 'production' ? '' : " 'unsafe-eval'"}`,
              "style-src 'self' 'unsafe-inline'",
              "img-src 'self' data: blob: https://*.blob.core.windows.net https://*.s3.amazonaws.com https://res.cloudinary.com https://*.tile.openstreetmap.org https://avatars.githubusercontent.com https://*.gravatar.com",
              "font-src 'self'",
              // connect-src allows hls.js to fetch the HLS manifest + segments
              // (from self and, for edge/tunnelled playback, any https host).
              "connect-src 'self' https: https://*.sentry.io wss: ws:",
              // media-src lets the <video> element play HLS segments (blob:/https).
              "media-src 'self' blob: data: https:",
              "frame-ancestors 'self'",
              "base-uri 'self'",
              "form-action 'self'",
            ].join('; '),
          },
        ],
      },
      {
        // Mobile API: allow any origin (Bearer token auth, no cookies)
        source: '/api/mobile/:path*',
        headers: [
          { key: 'Access-Control-Allow-Origin', value: '*' },
          { key: 'Access-Control-Allow-Methods', value: 'GET,DELETE,PATCH,POST,PUT,OPTIONS' },
          { key: 'Access-Control-Allow-Headers', value: 'Content-Type, Authorization' },
        ],
      },
      {
        // Web API: specific origin with credentials
        source: '/api/:path*',
        headers: [
          { key: 'Access-Control-Allow-Credentials', value: 'true' },
          { key: 'Access-Control-Allow-Origin', value: corsOrigin },
          { key: 'Access-Control-Allow-Methods', value: 'GET,DELETE,PATCH,POST,PUT,OPTIONS' },
          { key: 'Access-Control-Allow-Headers', value: 'X-CSRF-Token, X-Requested-With, Accept, Accept-Version, Content-Length, Content-MD5, Content-Type, Date, X-Api-Version, Authorization, X-API-Key' },
        ],
      },
    ]
  },
}

export default nextConfig
