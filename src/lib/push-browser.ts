/** Web push in the browser: what this device can do, and its subscription. Used by the notifications page and the shell. */
import type { PushDevice } from '@/server/push/devices'

const WANTED = 'vora-push'                              // localStorage: the address registered from here (one the browser dropped is renewed, one removed from the list is not)
const SIGNING_OUT = 'vora-push-signing-out'             // sessionStorage: "Log out" was pressed in this tab

export const isIos = () => /iPad|iPhone|iPod/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1)
export const isInstalled = () => matchMedia('(display-mode: standalone)').matches || (navigator as { standalone?: boolean }).standalone === true
export const canPush = () => 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window

const remember = (endpoint: string) => { try { if (endpoint) localStorage.setItem(WANTED, endpoint); else localStorage.removeItem(WANTED) } catch { /* storage is blocked: only the automatic renewal is lost */ } }
const remembered = () => { try { return localStorage.getItem(WANTED) ?? '' } catch { return '' } }
export const wanted = () => remembered() !== ''
export const markSigningOut = () => { try { sessionStorage.setItem(SIGNING_OUT, '1') } catch { /* as above */ } }
export const takeSigningOut = () => { try { const v = sessionStorage.getItem(SIGNING_OUT); sessionStorage.removeItem(SIGNING_OUT); return v === '1' } catch { return false } }

/** A name a person recognises in the list of devices. */
export function deviceLabel(): string {
  const ua = navigator.userAgent
  const os = isIos() ? (/iPhone|iPod/.test(ua) ? 'iPhone' : 'iPad') : /Android/.test(ua) ? 'Android' : /Windows/.test(ua) ? 'Windows' : /Mac/.test(ua) ? 'Mac' : /CrOS/.test(ua) ? 'ChromeOS' : 'Linux'
  const browser = /EdgA?\//.test(ua) ? 'Edge' : /SamsungBrowser/.test(ua) ? 'Samsung Internet' : /OPR\//.test(ua) ? 'Opera' : /Firefox|FxiOS/.test(ua) ? 'Firefox' : /Chrome|CriOS/.test(ua) ? 'Chrome' : 'Safari'
  return isInstalled() ? `${os}, VORA Admin app` : `${os}, ${browser}`
}

const API = '/admin/api/push'
export interface PushState { id: number; devices: PushDevice[] }
class Removed extends Error {}
async function answer<T>(r: Response): Promise<T> {
  if (r.status === 401) throw new Error('Your session has ended. Sign in again, then retry.')
  if (r.status === 410) throw new Removed('This device was removed')
  if (!r.ok || r.redirected) throw new Error((await r.text()).slice(0, 200) || 'The server did not answer')
  return r.json() as Promise<T>
}
export const call = async (body: Record<string, unknown>) => answer<PushState>(await fetch(API, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) }))

export const registerWorker = () => navigator.serviceWorker.register('/admin-sw.js', { scope: '/admin' })
export const currentSubscription = async () => (await navigator.serviceWorker.getRegistration('/admin'))?.pushManager.getSubscription() ?? null

const bytes = (b64: string) => Uint8Array.from(atob(b64.replace(/-/g, '+').replace(/_/g, '/')), (c) => c.charCodeAt(0))
const same = (a: ArrayBuffer | null, b: Uint8Array) => { const x = a ? new Uint8Array(a) : null; return !!x && x.length === b.length && x.every((v, i) => v === b[i]) }

/** Turns notifications on in this browser. The permission must have been granted already. */
export async function subscribe(step: 'save' | 'keep' = 'save'): Promise<PushState> {
  const { publicKey } = await answer<{ publicKey: string }>(await fetch(API))
  const key = bytes(publicKey)
  await registerWorker()
  const reg = await navigator.serviceWorker.ready
  let sub = await reg.pushManager.getSubscription()
  if (sub && !same(sub.options.applicationServerKey, key)) { await sub.unsubscribe(); sub = null }       // made for an earlier key pair: it would never receive anything
  sub ??= await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: key })
  const j = sub.toJSON()
  const state = await call({ step, endpoint: sub.endpoint, p256dh: j.keys?.p256dh, auth: j.keys?.auth, label: deviceLabel() })
  remember(sub.endpoint)
  return state
}

/** Checks a browser that has notifications on. Null when it was removed from the list on another device: it is then switched off here too. */
export async function renew(): Promise<PushState | null> {
  const known = (await currentSubscription())?.endpoint === remembered()
  try { return await subscribe(known ? 'keep' : 'save') } catch (e) {
    if (!(e instanceof Removed)) throw e
    await unsubscribe()
    return null
  }
}

export async function unsubscribe(): Promise<void> {
  remember('')
  await (await currentSubscription())?.unsubscribe()
}
