import { requireUser } from '@/server/auth/guard'
import { assertSameOrigin } from '@/server/auth/csrf'
import { errorResponse, HttpError } from '@/server/http'
import { many } from '@/server/data'
import { normalizeImport } from '@/lib/tracking/input'
export async function POST(request:Request){try{
 assertSameOrigin(request.headers);await requireUser(request);const raw=await request.text();if(raw.length>450000)throw new HttpError(413,'Import too large')
 let rows:ReturnType<typeof normalizeImport>;try{rows=normalizeImport(JSON.parse(raw))}catch(e){throw new HttpError(422,e instanceof Error?e.message:'Invalid rows')}
 const [deliveries,statuses]=await Promise.all([many('deliveries',q=>q.in('number',[...new Set(rows.map(r=>r.number))]),'number,status,etd'),many('shipment_statuses',q=>q.eq('active',true).eq('system_only',false),'code')]);const known=new Map(deliveries.map(d=>[d.number,d])),codes=new Set(statuses.map(s=>s.code)),seen=new Set<string>()
 return Response.json({errors:rows.flatMap((r,i)=>{const d=known.get(r.number),key=JSON.stringify(r);const message=seen.has(key)?'Duplicate row':!d?'Unknown tracking number':d.status!=='issued'?'Shipment is not issued':!codes.has(r.status_code)?'Status is not an active manual status':new Date(r.event_at).getTime()>Date.now()+300000?'Event time is in the future':r.metadata?.eta&&d.etd&&new Date(r.metadata.eta)<new Date(String(d.etd))?'ETA precedes ETD':'';seen.add(key);return message?[{row:i+2,message}]:[]})},{headers:{'cache-control':'no-store'}})
 }catch(e){return errorResponse(e)}}
