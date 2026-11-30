import {notFound} from 'next/navigation'
import {AdminPage,type Notices} from '@/components/admin/AdminPage'
import {QuotationForm} from '@/components/admin/QuotationForm'
import {one} from '@/server/data'
import {routeId} from '@/server/http'
import {requirePageUser} from '@/server/page-auth'
import {canReviseQuotation} from '@/lib/commercial-revision'
import {today} from '@/server/dates'
export default async function Page({params,searchParams}:{params:Promise<{id:string}>;searchParams:Promise<Notices>}){
 await requirePageUser(); const id=routeId((await params).id); const original=id>0?await one('quotations',q=>q.eq('id',id)):undefined
 if(!original || !original.customerId || !canReviseQuotation(original.status,original.validUntil,today(),'recreate')) notFound()
 
 return <AdminPage heading="Recreate quotation" sp={await searchParams}><p><a href={`/admin/quotations/${id}`}>Back to original quotation</a></p><QuotationForm customerId={original.customerId as number} leadId={(original.leadId as number)||null} revision={{mode:'recreate',original}}/></AdminPage>
}
