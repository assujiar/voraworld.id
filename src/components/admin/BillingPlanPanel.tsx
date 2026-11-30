import {BillingPlanEditor} from './BillingPlanEditor'
import {createMilestoneInvoiceAction,editMilestoneInvoiceAction} from '@/actions/billing'
import {Back} from '@/components/admin/AdminPage'
import {PendingForm} from '@/components/feedback/scope'
import {AsyncButton} from '@/components/feedback/AsyncButton'
import {many,rpc,type Row} from '@/server/data'
import {money} from '@/server/money'
import {today} from '@/server/dates'
import {BILLING_TRIGGERS,billingBalances,type BillingSummary} from '@/lib/billing-plan'
import {INVOICE_LABEL} from '@/server/finance/labels'
export const getBillingPlan=(quotationId:number)=>rpc<BillingSummary>('billing_plan_summary',{p_quotation:quotationId})
async function bankOptions(currency:string){return many('bank_accounts',q=>q.eq('active',true).eq('currency',currency).order('position'),'id,bank_name,account_number,is_default')}
function BankSelect({banks,selected}:{banks:Row[];selected?:number}){return <select name="bank_id" required defaultValue={selected ?? (banks.find(b=>b.isDefault)?.id as number | undefined) ?? ''}><option value="">Select account</option>{banks.map(b=><option key={b.id as number} value={b.id as number}>{String(b.bankName)} · {String(b.accountNumber)}</option>)}</select>}
export async function BillingPlanPanel({quotation,summary}:{quotation:Row;summary:BillingSummary}){
 const id=quotation.id as number,cur=quotation.currency as string,total=quotation.totalMinor as number,here=`/admin/quotations/${id}`
 const balances=billingBalances(total,summary)
 const banks=summary.rows.some(r=>r.ready&&!r.invoice_id)?await bankOptions(cur):[]
 return <section className="admin-panel billing-plan"><h3>Payment milestones &amp; billing</h3>
  {!summary.rows.length&&<p className="note">{summary.locked?'Existing invoice history uses standard delivery billing. A new milestone plan cannot be mixed with it.':'Optional: configure advance billing or split the quotation into payment milestones. Without a plan, the standard POD-based invoice workflow applies.'}</p>}
  {summary.rows.length>0&&<><div className="metrics billing-plan-metrics">{[['Contract total',total],['Issued invoices',summary.billed],['Draft invoices',summary.draft],['Confirmed receipts',summary.paid],['Issued outstanding',summary.outstanding],['Unbilled contract value',balances.unbilled],['Remaining to collect',balances.remaining]].map(([label,value])=><div className="metric" key={String(label)}><span>{label}</span><strong>{money(Number(value),cur)}</strong></div>)}</div>
  <p className="mini muted">Remaining to collect includes both issued outstanding and unbilled contract value. Pending bank confirmations are excluded. Drafts reserve {money(summary.draft,cur)}; unallocated contract value is {money(balances.unallocated,cur)}.</p>
  <div className="billing-plan-stages">{summary.rows.map(r=><article className="billing-stage" key={r.id}><header><div><h4>{r.position}. {r.label} · {r.basis_points/100}%</h4><p className="mini muted">{BILLING_TRIGGERS[r.trigger_kind]}{r.trigger_date?` · ${r.trigger_date}`:''}</p></div><span className="status">{r.invoice_status?INVOICE_LABEL[r.invoice_status]:r.ready?'Ready to bill':'Waiting'}</span></header><p><strong>{money(r.total_minor,cur)}</strong>{r.invoice_id&&<> · <a href={`/admin/invoices/${r.invoice_id}`}>{r.invoice_number}</a> · Outstanding {money(r.outstanding_minor??0,cur)}</>}</p>
  {!r.invoice_id&&r.ready&&quotation.status==='validated'&&<PendingForm action={createMilestoneInvoiceAction} className="billing-stage-form"><input type="hidden" name="milestone_id" value={r.id}/><Back to={here}/><div className="admin-filter-grid"><div className="field"><label>Due date (blank uses customer terms)</label><input type="date" name="due_at" min={today()}/></div><div className="field"><label>Receiving bank</label><BankSelect banks={banks}/></div></div><div className="field"><label><input type="checkbox" name="confirm" value="yes" required/> Confirm agreed milestone and shipment scope.</label></div><AsyncButton className="button" disabled={!banks.length}>Create invoice draft</AsyncButton>{!banks.length&&<p className="note">Configure an active bank account in {cur} first.</p>}</PendingForm>}
  {!r.ready&&!r.invoice_id&&<p className="mini muted">Waiting for earlier milestone invoices to be issued, or for the trigger evidence.</p>}</article>)}</div></>}
  {!summary.locked&&quotation.status==='validated'&&<BillingPlanEditor quotationId={id} initial={summary.rows}/>}
  {summary.locked&&summary.rows.length>0&&<p className="note mini">Schedule locked after invoice creation. Void an eligible unpaid invoice to recreate that milestone; later invoices must be voided first. Approved allocation amounts are fixed.</p>}
 </section>
}
export async function MilestoneInvoiceEdit({invoice}:{invoice:Row}){
 const id=invoice.id as number, banks=await bankOptions(invoice.currency as string), existing=await many('invoice_bank_instructions',q=>q.eq('invoice_id',id),'bank_account_id')
 return <PendingForm action={editMilestoneInvoiceAction} className="admin-panel"><h4>Edit milestone draft</h4><p className="mini muted">The installment amount and tax are fixed by the approved schedule. Change payment instructions before issue.</p><input type="hidden" name="record" value={id}/><Back to={`/admin/invoices/${id}`}/><div className="admin-filter-grid"><div className="field"><label>Due date</label><input name="due_at" type="date" required defaultValue={invoice.dueAt as string} min={invoice.issuedAt as string}/></div><div className="field"><label>Receiving bank</label><BankSelect banks={banks} selected={existing[0]?.bankAccountId as number|undefined}/></div></div><AsyncButton className="button" disabled={!banks.length}>Save draft</AsyncButton></PendingForm>
}
