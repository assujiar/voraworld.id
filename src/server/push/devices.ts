import { generateVAPIDKeys } from 'web-push'
import { PUSH_TOPICS, type PushTopic } from '@/content/push-topics'
import { many, one, remove, update, upsert } from '../data'
import { ActionError } from '../errors'

/**
 * The devices that asked for notifications, and the VAPID key pair that identifies this site to the browsers' push services. The pair is made once
 * per database and kept in app_secrets (closed to the public API roles), so there is nothing to configure. Replacing it cuts off every device.
 */
export interface VapidKeys { publicKey: string; privateKey: string }
let cached: VapidKeys | undefined

export async function vapidKeys(): Promise<VapidKeys> {
  if (cached) return cached
  const read = async () => (await one('app_secrets', (q) => q.eq('key', 'push_vapid'), 'value'))?.value as string | undefined
  let stored = await read()
  if (!stored) {
    // Two first visitors at once: the unique key keeps one pair, and both read that one back.
    await upsert('app_secrets', { key: 'push_vapid', value: JSON.stringify(generateVAPIDKeys()) }, 'key', true)
    stored = await read()
  }
  if (!stored) throw new Error('The push key pair could not be stored')
  return (cached = JSON.parse(stored) as VapidKeys)
}

/** The push services browsers use. The server posts to the address a browser gives it, so any other host is refused. */
const PUSH_HOSTS = /^(fcm\.googleapis\.com|android\.googleapis\.com|jmt17\.google\.com|([a-z0-9-]+\.)*push\.apple\.com|([a-z0-9-]+\.)*notify\.windows\.com|([a-z0-9-]+\.)*push\.services\.mozilla\.com)$/
export function isPushEndpoint(value: string): boolean {
  if (value.length > 1000) return false
  try {
    const u = new URL(value)
    return u.protocol === 'https:' && !u.port && !u.username && !u.password && PUSH_HOSTS.test(u.hostname)
  } catch { return false }
}

export interface PushDevice { id: number; label: string; muted: string[]; createdAt: string; lastSentAt: string | null; lastError: string }
export interface PushSubscriptionInput { endpoint: string; p256dh: string; auth: string }

const COLUMNS = 'id,label,muted,created_at,last_sent_at,last_error'
const iso = (d: unknown) => (d instanceof Date ? d.toISOString() : null)

export async function devicesOf(userId: number): Promise<PushDevice[]> {
  const rows = await many('admin_push_devices', (q) => q.eq('user_id', userId).order('id', { ascending: false }), COLUMNS)
  return rows.map((r) => ({ id: r.id as number, label: r.label as string, muted: r.muted as string[], createdAt: iso(r.createdAt)!, lastSentAt: iso(r.lastSentAt), lastError: r.lastError as string }))
}

/** Saves this browser for the signed-in administrator. A browser belongs to whoever signed in on it last; its muted topics are kept. */
export async function saveDevice(userId: number, s: PushSubscriptionInput, label: string): Promise<number> {
  if (!isPushEndpoint(s.endpoint)) throw new ActionError('This browser uses a push service that is not supported')
  const size = (v: string) => (/^[A-Za-z0-9_-]+={0,2}$/.test(v) ? Buffer.from(v, 'base64url').length : 0)
  if (size(s.p256dh) !== 65 || size(s.auth) !== 16) throw new ActionError('The browser sent an incomplete subscription: reload the page and try again')
  const [row] = await upsert('admin_push_devices', { user_id: userId, endpoint: s.endpoint, p256dh: s.p256dh, auth: s.auth, label: label.slice(0, 80), last_error: '' }, 'endpoint')
  return row.id as number
}

/** The same, for a browser that says it is registered already: one that was removed from the list (on another device) stays removed. */
export async function keepDevice(userId: number, s: PushSubscriptionInput, label: string): Promise<number> {
  if (!(await one('admin_push_devices', (q) => q.eq('endpoint', s.endpoint), 'id'))) throw new ActionError('This device was removed', 410)
  return saveDevice(userId, s, label)
}

export const removeDevice = async (userId: number, id: number): Promise<void> => { await remove('admin_push_devices', (q) => q.eq('id', id).eq('user_id', userId)) }

export async function muteTopics(userId: number, id: number, muted: unknown): Promise<void> {
  const list: PushTopic[] = PUSH_TOPICS.map((t) => t.key).filter((k) => Array.isArray(muted) && muted.includes(k))
  const rows = await update('admin_push_devices', { muted: list }, (q) => q.eq('id', id).eq('user_id', userId))
  if (!rows.length) throw new ActionError('This device is no longer registered: turn notifications on again', 404)
}
