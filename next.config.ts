import type { NextConfig } from 'next'

const nextConfig: NextConfig = {
  // SecuredPD console, stations and phone app. All data comes from the SecuredPD API (securedpd-api repo) through
  // the /api pass-through in src/app/api/[...path]; set SPD_API_URL to its address.
  distDir: process.env.NEXT_DIST_DIR || '.next',
  reactCompiler: true,
  output: process.env.VERCEL ? undefined : 'standalone',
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
    return [
      {
        // Security headers for all routes. The phone app (/app) may be framed by our own pages only
        // (the workstation simulator embeds it); everything else may not be framed at all.
        source: '/:path*',
        headers: [
          { key: 'X-Frame-Options', value: 'SAMEORIGIN' },
          { key: 'X-Content-Type-Options', value: 'nosniff' },
          { key: 'Referrer-Policy', value: 'strict-origin-when-cross-origin' },
          { key: 'Permissions-Policy', value: 'camera=(self), microphone=(), geolocation=(self)' },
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
    ]
  },
}

export default nextConfig
