import { createHmac } from 'node:crypto'
import { clientIp } from '@/server/auth/cookies'
import { agentIpSalt,onVercel } from '@/server/env'
import { rpc } from '@/server/data'
import { normalizeTracking, TRACKING_NUMBER, type PublicShipment } from '@/lib/tracking/format'
export const dynamic = 'force-dynamic'
const headers = {'cache-control':'no-store, private','x-robots-tag':'noindex, nofollow','referrer-policy':'no-referrer'}
export async function POST(request: Request) {
  const reply = (body: unknown,status=200) => Response.json(body,{status,headers})
  try {
    const salt=agentIpSalt()
    if (!salt) return reply({error:'unavailable'},503)
    const ip=createHmac('sha256',salt).update((onVercel()?request.headers.get('x-vercel-forwarded-for')?.split(',')[0]?.trim():clientIp(request.headers))||'unknown').digest('hex')
    // Invalid requests also consume quota. Cap reads instead of trusting Content-Length.
    let number='', accessCode=''
    if (Number(request.headers.get('content-length')||0)<=512 && request.body) {
      const reader=request.body.getReader(); let size=0; const chunks:Uint8Array[]=[]
      try { for (;;) { const {done,value}=await reader.read(); if(done)break; size+=value.length; if(size>512){await reader.cancel();break} chunks.push(value) } } finally { reader.releaseLock() }
      if(size<=512) try { const body=JSON.parse(Buffer.concat(chunks).toString('utf8')); if(typeof body?.number==='string'&&body.number.length<=120) number=normalizeTracking(body.number); if(typeof body?.accessCode==='string'&&/^[a-f0-9]{32}$/i.test(body.accessCode.trim()))accessCode=body.accessCode.trim().toLowerCase() } catch { /* same not-found response */ }
    }
    const result=await rpc<{limited?:boolean;disabled?:boolean;shipment?:PublicShipment|null}>('shipment_public_lookup_v2',{p_ip_hash:ip,p_number:TRACKING_NUMBER.test(number)||accessCode?number:'',p_access_code:accessCode})
    if(result.disabled)return reply({error:'unavailable'},503)
    if(result.limited) return Response.json({error:'limited'},{status:429,headers:{...headers,'retry-after':'900'}})
    return result.shipment?reply({shipment:result.shipment}):reply({error:'not_found'},404)
  } catch { return reply({error:'unavailable'},503) }
}
