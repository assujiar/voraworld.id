import { one, rpc, toRows, update } from '../data'
import { enqueue, dispatch } from '../mail/outbox'
import { getMailConfig } from '../mail/config'
import { businessDateTime } from '../dates'
import {referenceContext} from './reference'
import { trackingLink } from '@/lib/tracking/format'

/** Intents are recorded in the same transaction as their event. A failed render/enqueue stays retryable. */
export async function drainShipmentNotifications(baseUrl:string,limit=10) {
 const rows=toRows('shipment_notification_intents',await rpc<unknown[]>('shipment_claim_notifications',{p_limit:limit}))
 let queued=0,failed=0
 for(const n of rows){
  const id=n.id as number, finish=async(error='')=>update('shipment_notification_intents',{completed_at:new Date(),last_error:error},q=>q.eq('id',id).is('completed_at',null))
  try {
   const event=await one('shipment_tracking_events',q=>q.eq('id',n.eventId as number))
   if(!event||event.invalidatedAt){await finish('Event invalidated');continue}
   const d=await one('deliveries',q=>q.eq('id',event.deliveryId as number),'id,number,tracking_visible,consignee_name,view_token,shipment_reference,reference_access_code')
   if(!d){await finish('Delivery missing');continue}
   const kind=String(n.kind), key=String(n.dedupeKey), number=String(d.number)
   const common={delivery_number:number,tracking_number:number,tracking_url:trackingLink(baseUrl,number)}
   let job
   if(kind==='milestone'){
    if(!d.trackingVisible||!event.publicVisible){await finish('Tracking is private');continue}
    const status=await one('shipment_statuses',q=>q.eq('code',event.statusCode as string),'label_en,label_id,notify')
    if(!status?.notify){await finish('Notification disabled');continue}
    job=await enqueue('shipment_milestone',String(n.recipient),{...common,...referenceContext(d),shipment_status:`${status.labelEn} / ${status.labelId}`,event_at:businessDateTime(new Date(String(event.eventAt)))},{dedupeKey:key})
   } else {
    const p=await one('delivery_proofs',q=>q.eq('id',event.proofId as number).eq('status','submitted'),'id,receiver_name,server_time')
    if(!p){await finish('POD invalidated');continue}
    const context={...common,consignee_name:d.consigneeName,receiver_name:p.receiverName,received_at:`${businessDateTime(p.serverTime as Date)} WIB`}
    if(kind==='pod_customer')job=await enqueue('delivery_received_customer',String(n.recipient),{...context,...referenceContext(d),pod_url:`${baseUrl}/pod/view/${d.viewToken}`},{dedupeKey:key,verify:[{kind:'pod',id:p.id as number}]})
    else {const conf=await getMailConfig();job=await enqueue('delivery_received_admin',String(conf?.adminEmail||'info@voraworld.id'),{...context,admin_url:`${baseUrl}/admin/deliveries/${d.id}`},{dedupeKey:key})}
   }
   if(job){await finish();queued++}else {
    const rule=await one('email_rules',q=>q.eq('key',kind==='milestone'?'shipment_milestone':kind==='pod_customer'?'delivery_received_customer':'delivery_received_admin'),'enabled')
    if(!rule?.enabled)await finish('Rule disabled');else throw new Error('SMTP unavailable or disabled')
   }
  } catch(e){failed++;await update('shipment_notification_intents',{last_error:e instanceof Error?e.message.slice(0,350):'Enqueue failed',next_attempt_at:new Date(Date.now()+Math.min(60,2**Math.min(Number(n.attempts),6))*60_000)},q=>q.eq('id',id).is('completed_at',null))}
 }
 return {queued,failed}
}
export async function dispatchShipmentNotifications(baseUrl:string){try{await drainShipmentNotifications(baseUrl)}catch(e){console.error("Shipment notification queue unavailable",e)}return dispatch(baseUrl)}
