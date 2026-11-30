import { requireUser } from '@/server/auth/guard'
import { one } from '@/server/data'
import { readEvidence } from '@/server/delivery/deliveries'
import { errorResponse, HttpError } from '@/server/http'
export const dynamic='force-dynamic'
export async function GET(request:Request,{params}:{params:Promise<{id:string}>}){try{
 await requireUser(request);const id=(await params).id;if(!/^\d{1,15}$/.test(id))throw new HttpError(404,'Not found')
 const e=await one('shipment_tracking_evidence',q=>q.eq('id',id),'storage_key,sha256,content_type');if(!e)throw new HttpError(404,'Not found')
 const bytes=await readEvidence(String(e.storageKey),String(e.sha256));return new Response(Buffer.from(bytes),{headers:{'content-type':String(e.contentType),'content-disposition':'attachment; filename="shipment-evidence"','cache-control':'no-store','x-content-type-options':'nosniff','referrer-policy':'no-referrer'}})
 }catch(e){return errorResponse(e)}}
