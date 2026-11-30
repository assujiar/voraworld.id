import {notFound} from 'next/navigation'
import {AdminPage,type Notices} from '@/components/admin/AdminPage'
import {InvoiceForm} from '@/components/admin/InvoiceForm'
import {one,many} from '@/server/data'
import {routeId} from '@/server/http'
import {requirePageUser} from '@/server/page-auth'
import {canReviseInvoice} from '@/lib/commercial-revision'

export default async function Page({params,searchParams}:{params:Promise<{id:string}>;searchParams:Promise<Notices>}){
 await requirePageUser(); const id=routeId((await params).id); const original=id>0?await one('invoices',q=>q.eq('id',id)):undefined
 if(!original || original.billingMilestoneId || !original.customerId || !canReviseInvoice(original.status,'edit')) notFound()
 const links=await many('invoice_delivery_notes',q=>q.eq('invoice_id',id).is('released_at',null),'delivery_id'); const deliveryIds=links.map(l=>l.deliveryId as number)
 return <AdminPage heading="Edit draft invoice" sp={await searchParams}><p><a href={`/admin/invoices/${id}`}>Back to original invoice</a></p><InvoiceForm customerId={original.customerId as number} quotationId={original.quotationId as number} deliveryIds={deliveryIds} revision={{mode:'edit',original}}/></AdminPage>
}
