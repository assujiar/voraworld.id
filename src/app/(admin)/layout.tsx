import type { Metadata, Viewport } from 'next'

export const dynamic = 'force-dynamic'
/** PDF rendering, uploads and sending email run inside these routes: allow more than the platform default. */
export const maxDuration = 30
export const metadata: Metadata = { title: { absolute: 'VORA Admin' }, robots: { index: false, follow: false }, icons: ICONS, manifest: ADMIN_MANIFEST, appleWebApp: { capable: true, title: 'VORA Admin', statusBarStyle: 'black-translucent' } }
export const viewport: Viewport = { themeColor: '#101720', width: 'device-width', initialScale: 1, viewportFit: 'cover' }

import { Suspense } from 'react'
import { ADMIN_MANIFEST, ICONS } from '@/lib/favicons'
import { NavProgress } from '@/components/feedback/NavProgress'

export default function AdminRoot({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en">
      <head>
        <link rel="preload" href="/static/fonts/archivo-latin-wdth.woff2" as="font" type="font/woff2" crossOrigin="anonymous" />
        <link rel="stylesheet" href="/static/css/site.css" />
        <link rel="stylesheet" href="/static/css/motion.css?v=2" />
        <link rel="stylesheet" href="/static/css/admin.css?v=48" />
        <link rel="stylesheet" href="/static/css/broadcast.css?v=1" />
        <link rel="stylesheet" href="/static/css/feedback.css?v=12" />
        <link rel="stylesheet" href="/static/css/admin-mobile.css?v=1" media="(max-width:780px)" />
      </head>
      <body className="admin-body"><Suspense fallback={null}><NavProgress /></Suspense>{children}</body>
    </html>
  )
}
