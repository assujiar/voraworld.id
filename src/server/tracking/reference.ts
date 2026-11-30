import {one,type Row} from '../data'
export function referenceContext(d:Row|undefined):Record<string,string>{
 const reference=String(d?.shipmentReference??'').trim(),code=String(d?.referenceAccessCode??'')
 return d?.trackingVisible && reference && /^[a-f0-9]{32}$/.test(code) ? {shipment_reference:reference,reference_access_code:code}:{}
}
export async function deliveryReferenceContext(id:number){return referenceContext(await one('deliveries',q=>q.eq('id',id),'shipment_reference,reference_access_code,tracking_visible'))}
