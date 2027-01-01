import { createECDH, randomBytes } from 'node:crypto'
import { devices, expect, test } from '@playwright/test'
import { BASE_URL, openContext, overflow, scalar, signIn, trackProblems } from './helpers'

/**
 * Web push in a real browser. No push service is reachable from a test, so the browser's subscription is a stand-in; everything else is real: the service worker,
 * the permission, the server's records, a push delivered to the worker through the browser's developer protocol, and the notification it shows.
 */
const ecdh = createECDH('prime256v1'); ecdh.generateKeys()
const KEYS = { p256dh: ecdh.getPublicKey('base64url'), auth: randomBytes(16).toString('base64url') }

const fakeSubscription = ({ keys }: { keys: typeof KEYS }) => {
  const make = (key: string) => ({
    endpoint: 'https://fcm.googleapis.com/fcm/send/e2e-' + 'x'.repeat(30),
    options: { applicationServerKey: Uint8Array.from(JSON.parse(key) as number[]).buffer },
    toJSON: () => ({ keys }),
    unsubscribe: async () => { localStorage.removeItem('e2e-sub'); return true },
  })
  PushManager.prototype.getSubscription = async () => { const k = localStorage.getItem('e2e-sub'); return (k ? make(k) : null) as unknown as PushSubscription }
  PushManager.prototype.subscribe = async (o) => { const k = JSON.stringify([...(o!.applicationServerKey as Uint8Array)]); localStorage.setItem('e2e-sub', k); return make(k) as unknown as PushSubscription }
}

test('turn on, choose topics, receive a push, sign out', async ({ browser }) => {
  const problems: string[] = []
  const { context, page } = await openContext(browser)
  await context.grantPermissions(['notifications'], { origin: BASE_URL })
  await context.addInitScript(fakeSubscription, { keys: KEYS })
  trackProblems(page, 'push', problems)
  await signIn(page)
  await expect(page.locator('.push-offer')).toBeVisible()
  await page.click('.push-offer a')
  await page.click('button:has-text("Turn on notifications")')
  await expect(page.getByText('Notifications are on for this device.')).toBeVisible()
  expect(await scalar('select count(*) from admin_push_devices')).toBe('1')

  await page.getByLabel('VORA Agent chats').click()
  await expect.poll(() => scalar('select muted::text from admin_push_devices')).toBe('{agent_chat}')
  await page.reload()
  await expect(page.getByLabel('VORA Agent chats')).not.toBeChecked()
  await expect(page.getByLabel('Enquiries')).toBeChecked()
  await page.goto('/admin')
  await expect(page.locator('.push-offer')).toHaveCount(0)

  // A push reaches the service worker and is shown with its text and its link.
  const cdp = await context.newCDPSession(page)
  const registration = new Promise<string>((resolve) => cdp.on('ServiceWorker.workerRegistrationUpdated', (e) => { const r = e.registrations.find((x) => x.scopeURL.endsWith('/admin')); if (r) resolve(r.registrationId) }))
  await cdp.send('ServiceWorker.enable')
  await cdp.send('ServiceWorker.deliverPushMessage', { origin: BASE_URL, registrationId: await registration, data: JSON.stringify({ title: 'New enquiry', body: 'Sample', url: '/admin/leads', tag: 't' }) })
  await expect.poll(() => page.evaluate(async () => (await (await navigator.serviceWorker.getRegistration('/admin'))!.getNotifications()).map((n) => [n.title, n.body, n.data.url]))).toEqual([['New enquiry', 'Sample', '/admin/leads']])

  await page.click('.logout-button')
  await page.waitForURL('**/admin/login')
  await expect.poll(() => page.evaluate(() => localStorage.getItem('e2e-sub'))).toBeNull()
  expect(problems).toEqual([])
  await context.close()
})

test('an iPhone in the browser is told to add the portal to the Home Screen first', async ({ browser }) => {
  const context = await browser.newContext({ ...devices['iPhone 15'], baseURL: BASE_URL })
  const page = await context.newPage()
  await signIn(page)
  await page.goto('/admin/notifications')
  await expect(page.getByText('Add to Home Screen', { exact: true })).toBeVisible()
  await expect(page.locator('button:has-text("Turn on notifications")')).toHaveCount(0)
  expect(await overflow(page)).toBeLessThanOrEqual(0)
  expect(await page.locator('link[rel=manifest]').getAttribute('href')).toBe('/admin.webmanifest')
  await context.close()
})
