import { safeEqual } from '@/server/crypto'
import { agentCleanup } from '@/server/agent/security'
import { afterResponse } from '@/server/after'
import { publicBaseUrl } from '@/server/env'
import { dispatch } from '@/server/mail/outbox'
import { drainShipmentNotifications } from '@/server/tracking/notifications'

export const dynamic = 'force-dynamic'
export const maxDuration = 60

/**
 * Scheduled retry of queued emails (Vercel Cron calls this daily and sends `Authorization: Bearer $CRON_SECRET`).
 * Without a long random CRON_SECRET the endpoint does not exist as far as callers can tell: it answers 401.
 */
export async function GET(request: Request) {
  const secret = process.env.CRON_SECRET || ''
  const given = /^Bearer (\S+)$/.exec(request.headers.get('authorization') || '')?.[1] ?? ''
  const headers = { 'cache-control': 'no-store', 'x-robots-tag': 'noindex' }
  if (secret.length < 32 || !given || !safeEqual(given, secret)) return new Response('Unauthorized', { status: 401, headers })
  if (process.env.VORA_AGENT_ENABLED !== 'false') afterResponse(() => agentCleanup())
  try { await drainShipmentNotifications(publicBaseUrl(),30) } catch(e) { console.error("Shipment notification retry failed", e) }
  const result = await dispatch(publicBaseUrl(), 30)
  return Response.json(result, { headers })
}
