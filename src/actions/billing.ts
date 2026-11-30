'use server'
import { ActionError, adminRun } from '@/server/action'
import { int, str } from '@/server/http'
import { rpc } from '@/server/data'
import { isIsoDay } from '@/server/dates'
import { basisPoints, BILLING_TRIGGERS, type BillingInput, type BillingTrigger } from '@/lib/billing-plan'

export async function saveBillingPlanAction(form: FormData) {
  return adminRun(form, async ({user}) => {
    const id = int(form,'quotation_id')
    const labels = form.getAll('label'), triggers = form.getAll('trigger_kind'), dates = form.getAll('trigger_date'), percentages = form.getAll('percent')
    const rows: BillingInput[] = []
    if (form.get('clear') !== 'yes') {
      if (!labels.length || labels.length>10 || [triggers,dates,percentages].some(a=>a.length!==labels.length)) throw new ActionError('Invalid billing schedule')
      for (let n=0;n<labels.length;n++) {
        const label=String(labels[n]).replaceAll('\u0000','').trim(), trigger=String(triggers[n]) as BillingTrigger, date=String(dates[n])
        if (!label || label.length>100 || !Object.prototype.hasOwnProperty.call(BILLING_TRIGGERS,trigger)) throw new ActionError('Invalid milestone name or trigger')
        let bp:number
        try { bp=basisPoints(String(percentages[n])) } catch(e) { throw new ActionError((e as Error).message) }
        if (trigger==='date' && !isIsoDay(date)) throw new ActionError('Select the milestone date')
        rows.push({label,trigger_kind:trigger,trigger_date:trigger==='date'?date:'',basis_points:bp})
      }
      if(rows.reduce((sum,r)=>sum+r.basis_points,0)!==10000) throw new ActionError('Payment milestones must total exactly 100%')
    }
    await rpc('billing_plan_save',{p_actor:user.id,p_quotation:id,p_rows:rows,p_confirm:form.get('confirm')==='yes'})
    return {to:`/admin/quotations/${id}`,notice:rows.length?'Billing schedule saved':'Billing schedule removed'}
  })
}
export async function createMilestoneInvoiceAction(form: FormData) {
  return adminRun(form, async ({user})=>{
    const due=str(form,'due_at',10)
    if(due&&!isIsoDay(due)) throw new ActionError('Invalid due date')
    const id=await rpc<number>('billing_invoice_create',{p_actor:user.id,p_milestone:int(form,'milestone_id'),p_due:due||null,p_bank:int(form,'bank_id'),p_confirm:form.get('confirm')==='yes'})
    return {to:`/admin/invoices/${id}`,notice:'Milestone invoice draft and pre-payment receipt created'}
  })
}
export async function editMilestoneInvoiceAction(form: FormData) {
  return adminRun(form, async ({user})=>{
    const id=int(form,'record')
    const due=str(form,'due_at',10)
    if(!isIsoDay(due)) throw new ActionError('Invalid due date')
    await rpc('billing_invoice_edit',{p_actor:user.id,p_id:id,p_due:due,p_bank:int(form,'bank_id')})
    return {to:`/admin/invoices/${id}`,notice:'Milestone invoice draft updated'}
  })
}
