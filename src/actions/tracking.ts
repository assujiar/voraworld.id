'use server'
import { randomUUID, createHash } from 'node:crypto'
import { adminRun, ActionError } from '@/server/action'
import { one, rpc } from '@/server/data'
import { int, str, fileBytes } from '@/server/http'
import { putObject, removeObject } from '@/server/storage'
import { afterResponse } from '@/server/after'
import { publicBaseUrl } from '@/server/env'
import { dispatchShipmentNotifications } from '@/server/tracking/notifications'
import { normalizeImport, shipmentTime } from '@/lib/tracking/input'
const path=(id:number)=>`/admin/deliveries/${id}`
const field=(form:FormData,key:string,max:number)=>{const v=String(form.get(key)??'').trim();if(v.length>max||v.includes('\0'))throw new ActionError(`${key} is invalid or too long`);return v}
const flag=(form:FormData,key:string)=>form.get(key)==='on'||form.get(key)==='true'
const time=(v:string,optional=false)=>{try{return shipmentTime(v,optional)}catch(e){throw new ActionError(e instanceof Error?e.message:'Invalid time')}}
const kick=()=>afterResponse(()=>dispatchShipmentNotifications(publicBaseUrl()))
export async function saveTrackingMetadataAction(form:FormData){return adminRun(form,async({user})=>{
 const id=int(form,'record');await rpc('shipment_metadata',{p_actor:user.id,p_id:id,p:{commodity:field(form,'commodity',120),service_type:field(form,'service_type',120),transport_mode:field(form,'transport_mode',120),etd:time(field(form,'etd',40),true),eta:time(field(form,'eta',40),true),tracking_visible:flag(form,'tracking_visible'),public_origin:field(form,'public_origin',120),public_destination:field(form,'public_destination',120)}})
 return {to:path(id),notice:'Shipment details saved'}
})}
export async function addTrackingEventAction(form:FormData){return adminRun(form,async({user})=>{
 const id=int(form,'record'),key=field(form,'event_key',100),old=field(form,'supersedes_id',20)
 if(!/^manual:[0-9a-f-]{36}$/.test(key)||old&&!/^\d{1,15}$/.test(old))throw new ActionError('Invalid milestone identifier')
 const p:Record<string,unknown>={event_key:key,status_code:field(form,'status_code',40),event_at:time(field(form,'event_at',40)),location:field(form,'location',120),public_remarks:field(form,'public_remarks',500),internal_remarks:field(form,'internal_remarks',2000),...(form.get('public_visible')==='default'?{}:{public_visible:flag(form,'public_visible')}),notify_requested:flag(form,'notify'),supersedes_id:old,reason:field(form,'correction_reason',500)}
 // Private evidence: PDF, JPEG or PNG, checked by magic bytes. It never appears in the public lookup.
 const existing=await one('shipment_tracking_events',q=>q.eq('event_key',key),'delivery_id');if(existing){if(existing.deliveryId!==id)throw new ActionError('Event key conflict',409);return {to:path(id),notice:'Milestone already recorded'}}
 const bytes=await fileBytes(form,'evidence',2_000_000);let storageKey:string|undefined
 if(bytes){const b=Buffer.from(bytes);const kind=b.subarray(0,5).toString()==='%PDF-'?['pdf','application/pdf']:b[0]===255&&b[1]===216&&b[2]===255?['jpg','image/jpeg']:b.subarray(0,8).equals(Buffer.from([137,80,78,71,13,10,26,10]))?['png','image/png']:null;if(!kind)throw new ActionError('Evidence must be PDF, JPEG or PNG');storageKey=`tracking/${id}/${randomUUID()}.${kind[0]}`;await putObject('documents',storageKey,bytes,kind[1]);p.evidence={key:storageKey,sha256:createHash('sha256').update(bytes).digest('hex'),content_type:kind[1]}}
 try { await rpc('shipment_add_event',{p_actor:user.id,p_id:id,p}) } catch(e){if(storageKey){/* only delete if the database confirms no event references it (timeout may occur after commit) */try{const used=await one('shipment_tracking_evidence',q=>q.eq('storage_key',storageKey!),'id');if(!used)await removeObject('documents',storageKey)}catch{/* preserve uncertain evidence */}}throw e}
 if(storageKey){try{const used=await one('shipment_tracking_evidence',q=>q.eq('storage_key',storageKey!),'id');if(!used)await removeObject('documents',storageKey)}catch{/* no data loss */}}
 kick();return {to:path(id),notice:'Milestone saved'}
})}
export async function saveShipmentStatusAction(form:FormData){return adminRun(form,async({user})=>{
 const code=field(form,'code',40).toUpperCase();await rpc('shipment_save_status',{p_actor:user.id,p:{code,label_en:field(form,'label_en',100),label_id:field(form,'label_id',100),category:field(form,'category',20),position:int(form,'position'),active:flag(form,'active'),public_default:flag(form,'public_default'),notify:flag(form,'notify'),color:field(form,'color',7),public_remarks_en:field(form,'public_remarks_en',500),public_remarks_id:field(form,'public_remarks_id',500)}})
 await rpc('shipment_save_recipients',{p_actor:user.id,p_code:code,p_consignee:flag(form,'notify_consignee'),p_shipper:flag(form,'notify_shipper'),p_customer:flag(form,'notify_customer')})
 return {to:'/admin/tracking/statuses',notice:'Tracking status saved'}
})}
export async function importShipmentEventsAction(form:FormData){return adminRun(form,async({user})=>{
 let rows;try{const raw=field(form,'rows',450000);rows=normalizeImport(JSON.parse(raw))}catch(e){throw new ActionError(e instanceof Error?e.message:'Invalid import')}
 const hash=(v:unknown)=>createHash('sha256').update(JSON.stringify(v)).digest('hex')
 const prepared=rows.map(r=>({...r,event_key:`import:${hash(r)}`}));if(new Set(prepared.map(r=>r.event_key)).size!==prepared.length)throw new ActionError('Duplicate rows in the import')
 const n=await rpc<number>('shipment_import',{p_actor:user.id,p_digest:hash(prepared),p_rows:prepared});kick();return {to:'/admin/tracking/import',notice:n?`Processed ${n} rows`:'Batch was already imported'}
})}

export async function setTrackingEnabledAction(form:FormData){return adminRun(form,async({user})=>{
 const enabled=field(form,'enabled',5)==='true';await rpc('shipment_set_enabled',{p_actor:user.id,p_enabled:enabled});return {to:'/admin/tracking',notice:enabled?'Public tracking activated':'Public tracking disabled'}
})}
