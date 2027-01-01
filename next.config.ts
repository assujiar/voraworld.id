import type { NextConfig } from 'next'

const isProd = process.env.NODE_ENV === 'production'

// No third-party origins are used outside the public site (see publicCsp). Supabase Storage hosts the images uploaded in the admin.
// Next.js itself needs inline bootstrap scripts, and the dev server needs eval + websockets.
const buildCsp = (google: boolean) => [
  "default-src 'self'",
  `script-src 'self' 'unsafe-inline'${isProd ? '' : " 'unsafe-eval'"}${google ? ' https://www.googletagmanager.com' : ''}`,
  "style-src 'self' 'unsafe-inline'",
  "img-src 'self' data: https://*.supabase.co" + (google ? ' https://www.googletagmanager.com https://*.google-analytics.com' : ''),
  "font-src 'self' data:",
  `connect-src 'self'${isProd ? '' : ' ws: wss:'}${google ? ' https://www.googletagmanager.com https://*.google-analytics.com https://*.analytics.google.com' : ''}`,
  ...(google ? ["frame-src https://www.googletagmanager.com"] : []),
  "object-src 'none'",
  "base-uri 'self'",
  "form-action 'self'",
  "frame-ancestors 'none'",
].join('; ')
const csp = buildCsp(false)
// Public pages load Google Tag Manager (components/site/GoogleTagManager.tsx) and may send Google Analytics hits.
// A tag from another vendor added in the container needs its hosts here too. Admin and private document pages stay closed.
const publicCsp = buildCsp(true)

const security = [
  { key: 'X-Content-Type-Options', value: 'nosniff' },
  { key: 'Referrer-Policy', value: 'strict-origin-when-cross-origin' },
  { key: 'X-Frame-Options', value: 'DENY' },
  { key: 'Permissions-Policy', value: 'camera=(), microphone=(), geolocation=()' },
  { key: 'Content-Security-Policy', value: csp },
  { key: 'Cross-Origin-Opener-Policy', value: 'same-origin' },
  ...(isProd ? [{ key: 'Strict-Transport-Security', value: 'max-age=31536000; includeSubDomains' }] : []),
]

const config: NextConfig = {
  poweredByHeader: false,
  // PDF.js (the page preview where the seal is placed) mentions the optional Node module `canvas`; the browser build never loads it.
  webpack: (webpack) => { webpack.resolve.alias = { ...webpack.resolve.alias, canvas: false }; return webpack },
  // unpdf ships its own PDF.js build and uses import.meta: it must be loaded from node_modules, not bundled.
  serverExternalPackages: ['unpdf'],
  reactStrictMode: true,
  // Uploads are capped by MAX_UPLOAD_BYTES in the app (and by Vercel's 4.5 MB request limit).
  experimental: { serverActions: { bodySizeLimit: '10mb' } },
  // A download link ends in the file's own name (see content/file-names.ts): the same route answers, the browser keeps the name it sees.
  async rewrites() {
    return [
      { source: '/admin/:kind(documents|invoices|quotations|receipts|prepayment-receipts|deliveries)/:id/pdf/:name', destination: '/admin/:kind/:id/pdf' },
      { source: '/admin/deliveries/:id/pod-pdf/:name', destination: '/admin/deliveries/:id/pod-pdf' },
      { source: '/admin/documents/:id/source/:name', destination: '/admin/documents/:id/source' },
      { source: '/admin/documents/:id/artifact/:version/:name', destination: '/admin/documents/:id/artifact/:version' },
      { source: '/admin/signing/:id/file/:name', destination: '/admin/signing/:id/file' },
      { source: '/admin/quotation-approvals/:id/file/:name', destination: '/admin/quotation-approvals/:id/file' },
    ]
  },
  async redirects() {
    return [{ source: '/', destination: '/en', permanent: false }]
  },
  async headers() {
    return [
      { source: '/:path*', headers: security },
      // The last matching rule wins for a repeated header.
      { source: '/:locale(en|id)/:path*', headers: [{ key: 'Content-Security-Policy', value: publicCsp }] },
      { source: '/verify/:path*', headers: [{ key: 'X-Robots-Tag', value: 'noindex, nofollow' }, { key: 'Cache-Control', value: 'no-store' }, { key: 'Referrer-Policy', value: 'no-referrer' }] },
      // The receiver's phone: geolocation may be asked for (the form makes it optional); the camera is reached through the file input, which needs no policy.
      { source: '/:locale(en|id)/track', headers: [{ key: 'X-Robots-Tag', value: 'noindex, nofollow' }, { key: 'Cache-Control', value: 'no-store' }, { key: 'Referrer-Policy', value: 'no-referrer' }] },
      { source: '/pod/:path*', headers: [{ key: 'Permissions-Policy', value: 'camera=(), microphone=(), geolocation=(self)' }, { key: 'X-Robots-Tag', value: 'noindex, nofollow' }, { key: 'Cache-Control', value: 'no-store' }, { key: 'Referrer-Policy', value: 'no-referrer' }] },
      { source: '/quotation-approval/:path*', headers: [{ key: 'X-Robots-Tag', value: 'noindex, nofollow' }, { key: 'Cache-Control', value: 'no-store' }, { key: 'Referrer-Policy', value: 'no-referrer' }] },
      { source: '/:locale(en|id)/preview/:path*', headers: [{ key: 'X-Robots-Tag', value: 'noindex, nofollow' }, { key: 'Cache-Control', value: 'no-store' }] },
      { source: '/static/:path*', headers: [{ key: 'Cache-Control', value: 'public, max-age=86400, stale-while-revalidate=604800' }] },
    ]
  },
}

export default config
