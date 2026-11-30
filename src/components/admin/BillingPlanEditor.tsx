'use client'
import {useState} from 'react'
import {saveBillingPlanAction} from '@/actions/billing'
import {AsyncButton} from '@/components/feedback/AsyncButton'
import {PendingForm} from '@/components/feedback/scope'
import {basisPoints,BILLING_TRIGGERS,type BillingRow,type BillingTrigger} from '@/lib/billing-plan'
type Draft={key:number;label:string;trigger:BillingTrigger;percent:string;date:string}
const make=(key:number,label='',trigger:BillingTrigger='manual',percent='')=>({key,label,trigger,percent,date:''})
export function BillingPlanEditor({quotationId,initial}:{quotationId:number;initial:BillingRow[]}){
 const [rows,setRows]=useState<Draft[]>(()=>initial.length?initial.map(r=>({key:r.position,label:r.label,trigger:r.trigger_kind,percent:String(r.basis_points/100),date:r.trigger_date??''})):[make(1,'Advance at pickup','pickup','50'),make(2,'Balance on delivery','delivered','50')])
 const [next,setNext]=useState(11)
 const [confirmed,setConfirmed]=useState(false)
 const total=rows.reduce((a,r)=>{try{return a+basisPoints(r.percent)}catch{return a}},0)
 const update=(key:number,patch:Partial<Draft>)=>{setRows(old=>old.map(r=>r.key===key?{...r,...patch}:r));setConfirmed(false)}
 const preset=(kind:'pickup'|'approval'|'delivery')=>{setRows(kind==='delivery'?[make(1,'Full payment on delivery','delivered','100')]:[make(1,kind==='pickup'?'Advance at pickup':'Advance on approval',kind,'50'),make(2,'Balance on delivery','delivered','50')]);setConfirmed(false)}
 return <><PendingForm action={saveBillingPlanAction} className="billing-plan-editor" preserveValues>
  <input type="hidden" name="quotation_id" value={quotationId}/><input type="hidden" name="_back" value={`/admin/quotations/${quotationId}`}/>
  <p className="mini muted">Enter the schedule agreed in the validated quotation. Percentages apply to its total; tax is allocated proportionally. No invoices are issued automatically.</p>
  <div className="inline-actions"><button type="button" className="button-outline" onClick={()=>preset('pickup')}>50% pickup / 50% delivery</button><button type="button" className="button-outline" onClick={()=>preset('approval')}>50% advance / 50% delivery</button><button type="button" className="button-outline" onClick={()=>preset('delivery')}>100% delivery</button></div>
  {rows.map((r,i)=><div className="billing-plan-row" key={r.key}><div className="field"><label htmlFor={`bill-label-${r.key}`}>Milestone {i+1}</label><input id={`bill-label-${r.key}`} name="label" value={r.label} onChange={e=>update(r.key,{label:e.target.value})} maxLength={100} required/></div><div className="field"><label htmlFor={`bill-trigger-${r.key}`}>Trigger</label><select id={`bill-trigger-${r.key}`} name="trigger_kind" value={r.trigger} onChange={e=>update(r.key,{trigger:e.target.value as BillingTrigger})}>{Object.entries(BILLING_TRIGGERS).map(([k,v])=><option key={k} value={k}>{v}</option>)}</select></div><div className="field"><label htmlFor={`bill-percent-${r.key}`}>Share (%)</label><input id={`bill-percent-${r.key}`} name="percent" type="number" min="0.01" max="100" step="0.01" value={r.percent} onChange={e=>update(r.key,{percent:e.target.value})} required/></div>{r.trigger==='date'?<div className="field"><label htmlFor={`bill-date-${r.key}`}>Billing date (WIB)</label><input id={`bill-date-${r.key}`} type="date" name="trigger_date" required value={r.date} onChange={e=>update(r.key,{date:e.target.value})}/></div>:<input type="hidden" name="trigger_date" value=""/>}<button type="button" className="button-outline" disabled={rows.length===1} onClick={()=>{setRows(old=>old.filter(x=>x.key!==r.key));setConfirmed(false)}}>Remove</button></div>)}
  <div className="inline-actions"><button type="button" className="button-outline" disabled={rows.length>=10} onClick={()=>{setRows(old=>[...old,make(next)]);setNext(x=>x+1);setConfirmed(false)}}>Add milestone</button><strong>Total: {(total/100).toFixed(2)}%</strong></div>
  <p className="note mini">Pickup and delivery triggers check every current non-void shipment on the quotation. Confirm that all intended shipments are registered before generating the invoice. A pickup requires a recorded Picked up event; delivery requires submitted PODs.</p>
  <div className="field"><label><input type="checkbox" name="confirm" value="yes" checked={confirmed} onChange={e=>setConfirmed(e.target.checked)} required/> I confirm that the schedule matches the agreed quotation terms.</label></div>
  <AsyncButton className="button" disabled={total!==10000||!confirmed}>Save billing schedule</AsyncButton>
 </PendingForm>{initial.length>0&&<PendingForm action={saveBillingPlanAction}><input type="hidden" name="quotation_id" value={quotationId}/><input type="hidden" name="clear" value="yes"/><input type="hidden" name="_back" value={`/admin/quotations/${quotationId}`}/><div className="field"><label><input type="checkbox" required name="confirm" value="yes"/> Remove the unused billing schedule and restore standard delivery billing.</label></div><AsyncButton className="button-outline">Remove schedule</AsyncButton></PendingForm>}</>
}
