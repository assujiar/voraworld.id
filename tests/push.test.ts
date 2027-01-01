import { readFileSync } from 'node:fs'
import { createECDH, randomBytes } from 'node:crypto'
import { WebPushError } from 'web-push'
import { afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { GET, POST } from '@/app/(admin)/admin/api/push/route'
import { PUSH_TOPICS } from '@/content/push-topics'
import { createLead } from '@/server/leads'
import { isPushEndpoint, saveDevice, vapidKeys } from '@/server/push/devices'
import { sendToAdmins, setPushSender } from '@/server/push/notify'
import { createUser, sessionFor, type TestUser } from './helpers/actions'
import { cookieHeaderOf } from './helpers/auth'
import { sql } from './helpers/db'

/** Web push for administrators: who may register a device, who is notified, and what happens when a push service refuses. */
const browserKeys = () => { const e = createECDH('prime256v1'); e.generateKeys(); return { p256dh: e.getPublicKey('base64url'), auth: randomBytes(16).toString('base64url') } }
const sub = (name: string) => ({ endpoint: `https://fcm.googleapis.com/fcm/send/${name}-${'x'.repeat(20)}`, ...browserKeys() })
const sent: Array<{ endpoint: string; payload: { title: string; body: string; url: string; tag: string }; options: Record<string, unknown> }> = []
const record = (async (s: { endpoint: string }, payload: string, options: Record<string, unknown>) => { sent.push({ endpoint: s.endpoint, payload: JSON.parse(payload), options }); return { statusCode: 201, body: '', headers: {} } }) as unknown as Parameters<typeof setPushSender>[0]
const fail = (status: number) => (async (s: { endpoint: string }) => { throw new WebPushError('no', status, {}, '', s.endpoint) }) as unknown as Parameters<typeof setPushSender>[0]

let ari: TestUser, budi: TestUser, cookie: string, viewerCookie: string
beforeAll(async () => {
  ari = await createUser('ari@push.invalid', 'admin'); budi = await createUser('budi@push.invalid', 'admin')
  cookie = cookieHeaderOf(await sessionFor(ari)); viewerCookie = cookieHeaderOf(await sessionFor(await createUser('viewer@push.invalid', 'viewer')))
})
beforeEach(async () => { sent.length = 0; setPushSender(record); await sql`delete from admin_push_devices`; await sql`update users set active = true` })
afterEach(() => setPushSender(null))

const post = (body: unknown, as = cookie, headers: Record<string, string> = {}) => POST(new Request('http://testserver/admin/api/push', { method: 'POST', headers: { host: 'testserver', cookie: as, 'content-type': 'application/json', ...headers }, body: JSON.stringify(body) }))

describe('the key pair', () => {
  it('is made once, kept in the closed secrets table, and only its public half leaves the server', async () => {
    const keys = await vapidKeys()
    const rows = await sql`select value from app_secrets where key = 'push_vapid'`
    expect(rows).toHaveLength(1); expect(JSON.parse(rows[0].value)).toEqual(keys)
    const body = await (await GET(new Request('http://testserver/admin/api/push', { headers: { cookie } }))).text()
    expect(JSON.parse(body)).toEqual({ publicKey: keys.publicKey }); expect(body).not.toContain(keys.privateKey)
  })
})

describe('registering a device', () => {
  it('is for signed-in administrators on this site only', async () => {
    expect((await post({ step: 'save', ...sub('a') }, '')).status).toBe(401)
    expect((await post({ step: 'save', ...sub('a') }, viewerCookie)).status).toBe(403)
    expect((await post({ step: 'save', ...sub('a') }, cookie, { origin: 'https://evil.example' })).status).toBe(403)
    expect((await GET(new Request('http://testserver/admin/api/push'))).status).toBe(401)
    expect(await sql`select id from admin_push_devices`).toHaveLength(0)
  })
  it('accepts only the browsers\' own push services, so the server cannot be pointed at another host', async () => {
    for (const ok of ['https://web.push.apple.com/abc', 'https://wns2-sg2p.notify.windows.com/w/?token=x', 'https://updates.push.services.mozilla.com/wpush/v2/x', 'https://fcm.googleapis.com/fcm/send/x']) expect(isPushEndpoint(ok), ok).toBe(true)
    for (const bad of ['http://fcm.googleapis.com/x', 'https://fcm.googleapis.com:8443/x', 'https://fcm.googleapis.com.evil.example/x', 'https://evilpush.apple.com/x', 'https://127.0.0.1/x', 'https://u:p@fcm.googleapis.com/x', 'nonsense']) expect(isPushEndpoint(bad), bad).toBe(false)
    expect((await post({ step: 'save', ...sub('a'), endpoint: 'https://internal.example/secret-path' })).status).toBe(422)
    expect((await post({ step: 'save', ...sub('a'), p256dh: 'short' })).status).toBe(422)
  })
  it('saves one row per browser, keeps its topics on renewal, and never sends the address back', async () => {
    const s = sub('phone')
    const first = await (await post({ step: 'save', ...s, label: 'iPhone' })).json()
    await post({ step: 'topics', id: first.id, muted: ['lead', 'made-up'] })
    const res = await (await post({ step: 'keep', ...s, label: 'iPhone, VORA Admin app' })).json()
    expect(res.id).toBe(first.id)
    expect(res.devices).toEqual([expect.objectContaining({ id: first.id, label: 'iPhone, VORA Admin app', muted: ['lead'] })])
    expect(JSON.stringify(res)).not.toContain(s.endpoint)
  })
  it('does not bring back a device that was removed from the list', async () => {
    const s = sub('old')
    const { id } = await (await post({ step: 'save', ...s })).json()
    await post({ step: 'remove', id })
    expect((await post({ step: 'keep', ...s })).status).toBe(410)
    expect(await sql`select id from admin_push_devices`).toHaveLength(0)
  })
  it('lets nobody touch a colleague\'s device', async () => {
    const id = await saveDevice(budi.id, sub('budi'), 'Budi')
    expect((await post({ step: 'topics', id, muted: ['lead'] })).status).toBe(404)
    expect((await post({ step: 'test', id })).status).toBe(502)
    await post({ step: 'remove', id })
    expect((await sql`select muted from admin_push_devices where id = ${id}`)[0].muted).toEqual([])
    expect(sent).toHaveLength(0)
  })
})

describe('sending', () => {
  const m = { title: 'New enquiry', body: 'Sample', url: '/admin/leads/1' }
  it('reaches every device of every active administrator, except where the topic is off', async () => {
    const a = await saveDevice(ari.id, sub('a1'), ''); await saveDevice(ari.id, sub('a2'), ''); await saveDevice(budi.id, sub('b1'), '')
    await post({ step: 'topics', id: a, muted: ['lead'] })
    expect(await sendToAdmins('lead', m)).toBe(2)
    await sql`update users set active = false where id = ${budi.id}`
    sent.length = 0
    expect(await sendToAdmins('rfq', m)).toBe(2)
    expect(sent.every((s) => !s.endpoint.includes('b1'))).toBe(true)
    expect(sent[0].options).toMatchObject({ urgency: 'high', vapidDetails: { subject: 'https://voraworld.id' } })
  })
  it('forgets a device whose subscription ended, and keeps one that failed for another reason with the reason', async () => {
    await saveDevice(ari.id, sub('gone'), '')
    setPushSender(fail(410)); expect(await sendToAdmins('lead', m)).toBe(0)
    expect(await sql`select id from admin_push_devices`).toHaveLength(0)
    await saveDevice(ari.id, sub('busy'), '')
    setPushSender(fail(500)); await sendToAdmins('lead', m)
    expect((await sql`select last_error from admin_push_devices`)[0].lastError).toBe('The push service answered 500')
  })
  it('tells administrators about a new quotation request, with a link to it, and a failing push never loses the enquiry', async () => {
    await saveDevice(ari.id, sub('a1'), '')
    const input = { kind: 'rfq' as const, name: 'Sample QA', email: 'qa@example.invalid', phone: '+62 812 3456 7890', message: 'x', company: 'PT Contoh', mode: 'sea-freight', origin: 'Jakarta', destination: 'Singapore', cargo: 'x', pickup: '' }
    const lead = await createLead(input)
    await expect.poll(() => sent.length, { timeout: 5000 }).toBe(1)
    expect(sent[0].payload).toEqual({ title: 'New quotation request', body: 'Sample QA, PT Contoh: Jakarta to Singapore', url: `/admin/leads/${lead.id}`, tag: `/admin/leads/${lead.id}` })
    setPushSender(fail(500))
    expect((await createLead(input)).id).toBeGreaterThan(lead.id)
    await expect.poll(async () => (await sql`select last_error from admin_push_devices`)[0].lastError, { timeout: 5000 }).toContain('500')
  })
})

describe('the installable portal', () => {
  it('has its own manifest: standalone, opening and limited to /admin, which iPhone needs for web push', () => {
    const a = JSON.parse(readFileSync('public/admin.webmanifest', 'utf8'))
    expect(a).toMatchObject({ id: '/admin', start_url: '/admin', scope: '/admin', display: 'standalone' })
    expect(a.shortcuts.every((s: { url: string }) => s.url.startsWith('/admin/'))).toBe(true)
  })
  it('sends every topic from somewhere', () => {
    const code = ['src/server/leads.ts', 'src/server/finance/quotations.ts', 'src/server/delivery/deliveries.ts', 'src/app/api/agent/register/route.ts'].map((f) => readFileSync(f, 'utf8')).join('\n')
    for (const t of PUSH_TOPICS) expect(code, t.key).toContain(`topic: '${t.key}'`)
  })
})
