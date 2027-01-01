import { sendNotification, WebPushError } from 'web-push'
import type { PushTopic } from '@/content/push-topics'
import { afterResponse } from '../after'
import { isAdminRole } from '../auth/roles'
import { many, remove, update, type Row } from '../data'
import { PRODUCTION_ORIGIN, publicBaseUrl } from '../env'
import { ActionError } from '../errors'
import { vapidKeys } from './devices'

export interface PushMessage { title: string; body: string; /** A portal path, opened when the notification is tapped. */ url: string; /** A later message with the same tag replaces the earlier one. */ tag?: string }

type Send = typeof sendNotification
let send: Send = sendNotification
/** Tests replace the network call. `null` restores it. */
export function setPushSender(fn: Send | null): void { send = fn ?? sendNotification }

const clip = (s: string, n: number) => { const one = s.replace(/\s+/g, ' ').trim(); return one.length > n ? one.slice(0, n - 1) + '…' : one }

/** Sends one message to the given devices. A device whose subscription has ended (404, 410) is forgotten; any other failure is kept to show on its row. */
async function deliver(devices: Row[], m: PushMessage): Promise<number> {
  if (!devices.length) return 0
  const keys = await vapidKeys()
  const base = publicBaseUrl()
  // Apple refuses a contact address that is not a real https or mailto one.
  const vapidDetails = { ...keys, subject: base.startsWith('https://') ? base : PRODUCTION_ORIGIN }
  const payload = JSON.stringify({ title: clip(m.title, 80), body: clip(m.body, 180), url: m.url, tag: m.tag ?? m.url })
  const sent = await Promise.all(devices.map(async (d) => {
    const mine = (q: Parameters<Parameters<typeof update>[2]>[0]) => q.eq('id', d.id as number)
    try {
      await send({ endpoint: d.endpoint as string, keys: { p256dh: d.p256dh as string, auth: d.auth as string } }, payload, { vapidDetails, TTL: 86_400, urgency: 'high', timeout: 10_000 })
      await update('admin_push_devices', { last_sent_at: new Date(), last_error: '' }, mine)
      return true
    } catch (e) {
      const status = e instanceof WebPushError ? e.statusCode : 0
      if (status === 404 || status === 410) { await remove('admin_push_devices', mine); return false }
      console.error('push not delivered:', status || (e instanceof Error ? e.message : e))      // never the endpoint: it is a capability address
      await update('admin_push_devices', { last_error: status ? `The push service answered ${status}` : 'The push service could not be reached' }, mine)
      return false
    }
  }))
  return sent.filter(Boolean).length
}

/** Every device of every active administrator that has not switched the topic off. */
export async function sendToAdmins(topic: PushTopic, m: PushMessage): Promise<number> {
  const devices = await many('admin_push_devices')
  const wanted = devices.filter((d) => !(d.muted as string[]).includes(topic))
  if (!wanted.length) return 0
  const users = await many('users', (q) => q.in('id', [...new Set(wanted.map((d) => d.userId as number))]).eq('active', true), 'id,role')
  const admins = new Set(users.filter((u) => isAdminRole(u.role as string)).map((u) => u.id))
  return deliver(wanted.filter((d) => admins.has(d.userId)), m)
}

/** Notifies administrators once the visitor has their answer. Best effort: the record is stored already, and a push problem is only logged. */
export function pushAdmins({ topic, ...m }: PushMessage & { topic: PushTopic }): void {
  afterResponse(() => sendToAdmins(topic, m))
}

export async function sendTest(userId: number, id: number): Promise<void> {
  const devices = await many('admin_push_devices', (q) => q.eq('id', id).eq('user_id', userId))
  const ok = await deliver(devices, { title: 'VORA Admin', body: 'Notifications work on this device.', url: '/admin/notifications', tag: 'test' })
  if (!ok) throw new ActionError('The test could not be delivered. Turn notifications off and on again on this device.', 502)
}
