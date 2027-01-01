import { assertSameOrigin } from '@/server/auth/csrf'
import { requireUser } from '@/server/auth/guard'
import { ActionError } from '@/server/errors'
import { errorResponse } from '@/server/http'
import { devicesOf, keepDevice, muteTopics, removeDevice, saveDevice, vapidKeys } from '@/server/push/devices'
import { sendTest } from '@/server/push/notify'

const json = (body: unknown) => Response.json(body, { headers: { 'cache-control': 'no-store' } })
const text = (v: unknown) => (typeof v === 'string' ? v : '')

/** The public half of the key pair, which a browser needs to subscribe. */
export async function GET(request: Request) {
  try {
    await requireUser(request)
    return json({ publicKey: (await vapidKeys()).publicKey })
  } catch (e) { return errorResponse(e) }
}

/** The signed-in administrator's own devices: register this browser, choose its topics, send it a test, or remove one. */
export async function POST(request: Request) {
  try {
    assertSameOrigin(request.headers)
    const user = await requireUser(request)
    const b = await request.json().catch(() => null) as Record<string, unknown> | null
    const id = Number.isSafeInteger(b?.id) ? (b!.id as number) : 0
    let current = id
    switch (b?.step) {
      case 'save': case 'keep': current = await (b.step === 'keep' ? keepDevice : saveDevice)(user.id, { endpoint: text(b.endpoint), p256dh: text(b.p256dh), auth: text(b.auth) }, text(b.label)); break
      case 'topics': await muteTopics(user.id, id, b.muted); break
      case 'test': await sendTest(user.id, id); break
      case 'remove': await removeDevice(user.id, id); break
      default: throw new ActionError('Unknown request')
    }
    return json({ id: current, devices: await devicesOf(user.id) })
  } catch (e) { return errorResponse(e) }
}
