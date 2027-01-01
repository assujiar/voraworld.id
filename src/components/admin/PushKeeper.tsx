'use client'
import { useEffect, useState } from 'react'
import { usePathname } from 'next/navigation'
import { canPush, isIos, isInstalled, markSigningOut, registerWorker, renew, takeSigningOut, unsubscribe, wanted } from '@/lib/push-browser'

const LATER = 'vora-push-later', SYNCED = 'vora-push-synced'

/**
 * On every portal page: keeps the service worker current, renews this device's subscription once per visit (browsers replace or drop them without telling the site),
 * clears the number on the app icon, and, on the overview, offers notifications to a device that has not chosen yet.
 */
export function PushKeeper() {
  const path = usePathname()
  const [offer, setOffer] = useState(false)
  useEffect(() => {
    void (navigator as { clearAppBadge?: () => Promise<void> }).clearAppBadge?.().catch(() => undefined)
    const onSubmit = (e: SubmitEvent) => { if ((e.target as HTMLElement).querySelector('.logout-button')) markSigningOut() }
    document.addEventListener('submit', onSubmit, true)
    try { setOffer(!wanted() && !localStorage.getItem(LATER) && (canPush() ? Notification.permission !== 'denied' : isIos() && !isInstalled())) } catch { /* storage is blocked: no offer */ }
    if (canPush()) void (async () => {
      await registerWorker()
      if (!wanted() || Notification.permission !== 'granted' || sessionStorage.getItem(SYNCED)) return
      await renew()
      sessionStorage.setItem(SYNCED, '1')
    })().catch((e) => console.warn('push not renewed', e))
    return () => document.removeEventListener('submit', onSubmit, true)
  }, [])
  if (!offer || path !== '/admin') return null
  return (
    <div className="push-offer" role="region" aria-label="Notifications">
      <span>Get new leads, signed quotations and proofs of delivery as notifications on this device.</span>
      <span className="push-offer__do">
        <a className="button" href="/admin/notifications">Set up</a>
        <button type="button" className="button-outline" onClick={() => { localStorage.setItem(LATER, '1'); setOffer(false) }}>Not on this device</button>
      </span>
    </div>
  )
}

/** On the sign-in page, right after "Log out": this browser stops receiving the portal's notifications. A session that merely ran out keeps them. */
export function PushSignOut() {
  useEffect(() => { if (takeSigningOut() && canPush()) void unsubscribe().catch(() => undefined) }, [])
  return null
}
