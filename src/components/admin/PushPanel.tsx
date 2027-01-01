'use client'
import { useEffect, useState } from 'react'
import { PUSH_TOPICS } from '@/content/push-topics'
import { call, canPush, currentSubscription, isInstalled, isIos, renew, subscribe, unsubscribe } from '@/lib/push-browser'
import type { PushDevice } from '@/server/push/devices'

interface InstallPrompt extends Event { prompt(): Promise<unknown>; userChoice: Promise<{ outcome: string }> }
declare global { interface Window { __voraInstall?: InstallPrompt } }

type Status = 'checking' | 'ios-install' | 'unsupported' | 'blocked' | 'off' | 'on'
const when = (iso: string | null) => (iso ? new Date(iso).toLocaleString('en-GB', { dateStyle: 'medium', timeStyle: 'short', timeZone: 'Asia/Jakarta' }) + ' WIB' : 'nothing yet')
const message = (e: unknown) => (e instanceof Error ? e.message : 'Something went wrong: try again')

export function PushPanel({ initial }: { initial: PushDevice[] }) {
  const [devices, setDevices] = useState(initial)
  const [me, setMe] = useState(0)
  const [status, setStatus] = useState<Status>('checking')
  const [installed, setInstalled] = useState(false)
  const [ios, setIos] = useState(false)
  const [canInstall, setCanInstall] = useState(false)
  const [busy, setBusy] = useState('')
  const [note, setNote] = useState<{ bad: boolean; text: string } | null>(null)
  const mine = devices.find((d) => d.id === me)

  useEffect(() => {
    setInstalled(isInstalled()); setIos(isIos()); setCanInstall(Boolean(window.__voraInstall))
    const ready = () => setCanInstall(Boolean(window.__voraInstall))
    const done = () => { window.__voraInstall = undefined; setCanInstall(false); setInstalled(true) }
    addEventListener('vora-install', ready); addEventListener('appinstalled', done)
    void (async () => {
      if (isIos() && !isInstalled()) return setStatus('ios-install')
      if (!canPush()) return setStatus('unsupported')
      if (Notification.permission === 'denied') return setStatus('blocked')
      if (Notification.permission !== 'granted' || !(await currentSubscription())) return setStatus('off')
      const s = await renew()                           // confirms with the server that it still knows this browser
      if (!s) return setStatus('off')
      setDevices(s.devices); setMe(s.id); setStatus('on')
    })().catch((e) => { setStatus('off'); setNote({ bad: true, text: message(e) }) })
    return () => { removeEventListener('vora-install', ready); removeEventListener('appinstalled', done) }
  }, [])

  const run = async (what: string, fn: () => Promise<string | void>) => {
    setBusy(what); setNote(null)
    try { const text = await fn(); if (text) setNote({ bad: false, text }) } catch (e) { setNote({ bad: true, text: message(e) }) } finally { setBusy('') }
  }
  const enable = () => run('on', async () => {
    const permission = await Notification.requestPermission()         // first, inside the tap: Safari asks only then
    if (permission === 'denied') { setStatus('blocked'); return }
    if (permission !== 'granted') return 'Notifications stay off until you choose Allow.'
    const s = await subscribe()
    setDevices(s.devices); setMe(s.id); setStatus('on')
    return 'Notifications are on for this device.'
  })
  const removeOne = (id: number) => run(`remove-${id}`, async () => {
    if (id === me) { await unsubscribe(); setMe(0); setStatus('off') }
    setDevices((await call({ step: 'remove', id })).devices)
    return id === me ? 'Notifications are off for this device.' : 'The device was removed.'
  })
  const toggle = (key: string, on: boolean) => run('topics', async () => {
    const muted = on ? mine!.muted.filter((k) => k !== key) : [...mine!.muted, key]
    setDevices((await call({ step: 'topics', id: me, muted })).devices)
  })
  const install = () => run('install', async () => {
    const p = window.__voraInstall
    if (!p) return
    await p.prompt()
    const { outcome } = await p.userChoice
    window.__voraInstall = undefined; setCanInstall(false)               // a prompt can be used once
    if (outcome === 'accepted') return 'VORA Admin is installed. Open it from its icon.'
  })

  return (
    <div className="push-grid">
      <section className="admin-panel" aria-labelledby="push-here">
        <h2 id="push-here">This device</h2>
        {status === 'checking' ? <p className="muted" role="status">Checking this device…</p> : null}
        {status === 'ios-install' ? <>
          <p>iPhone and iPad allow notifications only from a site that is on the Home Screen (iOS 16.4 or later). Do this once:</p>
          <ol className="push-steps">
            <li>Tap the <strong>Share</strong> button of the browser.</li>
            <li>Choose <strong>Add to Home Screen</strong>. If you see <strong>Open as Web App</strong>, leave it on. Then tap <strong>Add</strong>.</li>
            <li>Open <strong>VORA Admin</strong> from its new icon and sign in there.</li>
            <li>Go to Settings, Push Notifications and turn notifications on.</li>
          </ol>
        </> : null}
        {status === 'unsupported' ? <p>This browser cannot receive notifications. Use a current Chrome, Edge, Firefox or Safari, outside private browsing.</p> : null}
        {status === 'blocked' ? <p>{ios ? 'Notifications are blocked. Open the iPhone Settings app, Notifications, VORA Admin, and allow them. Then reopen this page.' : 'Notifications are blocked for this site. Open the site settings from the icon beside the address, allow notifications, then reload this page.'}</p> : null}
        {status === 'off' ? <>
          <p>Notifications are off. Names of customers and document numbers can show on the lock screen, so turn them on only on a device that is yours.</p>
          <button type="button" className="button" disabled={Boolean(busy)} onClick={enable}>{busy === 'on' ? 'Turning on…' : 'Turn on notifications'}</button>
        </> : null}
        {status === 'on' && mine ? <>
          <p><strong>Notifications are on.</strong> Choose what this device is told about:</p>
          <div className="push-topics">
            {PUSH_TOPICS.map((t) => (
              <label className="agent-settings-toggle" key={t.key}>
                <input type="checkbox" checked={!mine.muted.includes(t.key)} disabled={Boolean(busy)} onChange={(e) => void toggle(t.key, e.target.checked)} />
                <span><strong>{t.label}</strong><small>{t.hint}</small></span>
              </label>
            ))}
          </div>
          <div className="push-actions">
            <button type="button" className="button" disabled={Boolean(busy)} onClick={() => void run('test', async () => { setDevices((await call({ step: 'test', id: me })).devices); return 'Test sent. It should appear within a few seconds.' })}>{busy === 'test' ? 'Sending…' : 'Send a test'}</button>
            <button type="button" className="button-outline" disabled={Boolean(busy)} onClick={() => void removeOne(me)}>Turn off</button>
          </div>
        </> : null}
        <p role={note?.bad ? 'alert' : 'status'} className={`push-note${note?.bad ? ' is-bad' : ''}`}>{note?.text}</p>
      </section>

      {status !== 'ios-install' ? (
        <section className="admin-panel" aria-labelledby="push-app">
          <h2 id="push-app">Shortcut to the portal</h2>
          {installed ? <p>You are using the installed VORA Admin app.</p> : <>
            <p>Install VORA Admin to open the portal from its own icon, without browser bars.</p>
            {canInstall ? <button type="button" className="button" disabled={Boolean(busy)} onClick={() => void install()}>Install VORA Admin</button> : (
              <ul className="push-steps">
                <li><strong>Android:</strong> browser menu, then Add to Home screen or Install app.</li>
                <li><strong>Chrome or Edge on a computer:</strong> the install icon in the address bar, or the browser menu.</li>
                <li><strong>Safari on a Mac:</strong> File, then Add to Dock.</li>
              </ul>
            )}
          </>}
        </section>
      ) : null}

      <section className="admin-panel push-wide" aria-labelledby="push-all">
        <h2 id="push-all">Your devices</h2>
        {devices.length ? (
          <ul className="push-devices">
            {devices.map((d) => (
              <li key={d.id}>
                <span><strong>{d.label || 'Unnamed device'}{d.id === me ? ' (this device)' : ''}</strong><small>Last notification: {when(d.lastSentAt)}{d.lastError ? `. Last problem: ${d.lastError}` : ''}</small></span>
                <button type="button" className="button-outline" disabled={Boolean(busy)} onClick={() => void removeOne(d.id)} aria-label={`Remove ${d.label || 'device'}`}>Remove</button>
              </li>
            ))}
          </ul>
        ) : <p className="muted">No device receives notifications yet.</p>}
      </section>
    </div>
  )
}
