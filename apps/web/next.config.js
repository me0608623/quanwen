const path = require('node:path');

/** @type {import('next').NextConfig} */
const nextConfig = {
  ...(process.env.VERCEL_ENV === 'production' || process.env.QW_CLOSED_BETA === '1'
    ? { env: { NEXT_PUBLIC_CLOSED_BETA: '1', NEXT_PUBLIC_API_URL: '/api/v1', NEXT_PUBLIC_OAUTH_PREVIEW: '0', NEXT_PUBLIC_OAUTH_PROVIDERS: '' } }
    : {}),
  ...(process.env.VERCEL_ENV === 'preview' &&
    process.env.VERCEL_GIT_COMMIT_REF === 'codex/repair-local-surveys'
    ? { env: { NEXT_PUBLIC_API_URL: '/api/v1', NEXT_PUBLIC_OAUTH_PROVIDERS: 'google,line,apple', NEXT_PUBLIC_OAUTH_PREVIEW: '1' } }
    : {}),
  output: 'standalone',
  outputFileTracingRoot: path.join(__dirname, '../../'),
  transpilePackages: ['shared-types'],
  images: {
    remotePatterns: [
      { protocol: 'https', hostname: 'lh3.googleusercontent.com' },
      { protocol: 'https', hostname: 'profile.line-scdn.net' },
      { protocol: 'https', hostname: '*.line-scdn.net' },
      { protocol: 'https', hostname: 'appleid.cdn-apple.com' },
    ],
  },
  // 安全 headers：防點擊劫持 / MIME 嗅探 / referrer 外洩（API 端有 helmet，前端頁面這裡補上）。
  async headers() {
    return [
      {
        source: '/:path*',
        headers: [
          { key: 'X-Frame-Options', value: 'SAMEORIGIN' },
          { key: 'X-Content-Type-Options', value: 'nosniff' },
          { key: 'Referrer-Policy', value: 'strict-origin-when-cross-origin' },
          { key: 'Permissions-Policy', value: 'camera=(), microphone=(), geolocation=(self)' },
        ],
      },
    ];
  },
};

module.exports = nextConfig;
