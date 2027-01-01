const CONTAINER_ID = 'GTM-MRD25LJL'

/** Live site only, so local runs, tests and Vercel preview deployments never add hits to the real statistics. */
const enabled = () => process.env.VERCEL_ENV === 'production'

/** Google's container snippet. The `gtm.js` event it pushes is what fires the "All Pages" trigger. Its hosts are allowed in next.config.ts. */
export function GoogleTagManager() {
  if (!enabled()) return null
  return <script dangerouslySetInnerHTML={{ __html: `(function(w,d,s,l,i){w[l]=w[l]||[];w[l].push({'gtm.start':new Date().getTime(),event:'gtm.js'});var f=d.getElementsByTagName(s)[0],j=d.createElement(s),dl=l!='dataLayer'?'&l='+l:'';j.async=true;j.src='https://www.googletagmanager.com/gtm.js?id='+i+dl;f.parentNode.insertBefore(j,f);})(window,document,'script','dataLayer','${CONTAINER_ID}');` }} />
}

export function GoogleTagManagerNoScript() {
  if (!enabled()) return null
  return <noscript><iframe src={`https://www.googletagmanager.com/ns.html?id=${CONTAINER_ID}`} height="0" width="0" style={{ display: 'none', visibility: 'hidden' }} title="Google Tag Manager" /></noscript>
}
