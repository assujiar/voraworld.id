'use client'
import { DataTable } from '@/components/admin/DataTable'
import { useState } from 'react'
import { PendingForm } from '@/components/feedback/scope'
import { AsyncButton } from '@/components/feedback/AsyncButton'
import { bulkBroadcastContactsAction } from '@/actions/broadcast'
import type { BroadcastGroup, ContactFilter } from '@/server/broadcast/groups'

export type ContactListRow={id:number;company:string;pic:string;email:string;tags:string[];consent:string}
export function BroadcastContactTable({rows,groups,filters,total,back}:{rows:ContactListRow[];groups:BroadcastGroup[];filters:ContactFilter;total:number;back:string}){
  const [selected,setSelected]=useState<number[]>([])
  const [all,setAll]=useState(false)
  const [action,setAction]=useState('add_group')
  const count=all?total:selected.length
  const pageChecked=rows.length>0&&rows.every(r=>selected.includes(r.id))
  const groupNames=new Map(groups.map(g=>[g.tag,g.name]))
  function toggle(id:number){setAll(false);setSelected(prev=>prev.includes(id)?prev.filter(x=>x!==id):[...prev,id])}
  return <PendingForm action={bulkBroadcastContactsAction}>
    <input type="hidden" name="_back" value={back}/><input type="hidden" name="filter_q" value={filters.q}/><input type="hidden" name="filter_consent" value={filters.consent}/><input type="hidden" name="filter_group" value={filters.group}/><input type="hidden" name="expected_count" value={total}/><input type="hidden" name="selection_scope" value={all?'all':'selected'}/>
    <div className="broadcast-selection"><div className="inline-actions"><strong>{count} selected</strong><button type="button" className="button-outline" disabled={!total||total>10000} onClick={()=>{setAll(true);setSelected(rows.map(r=>r.id))}}>Select all {total} matching</button><button type="button" className="button-outline" onClick={()=>{setAll(false);setSelected([])}}>Clear</button></div>
      <div className="admin-form-grid"><div className="field"><label htmlFor="bulk-action">Bulk action</label><select id="bulk-action" name="bulk_action" value={action} onChange={e=>setAction(e.target.value)}><option value="add_group">Add to group</option><option value="remove_group">Remove from group</option><option value="verify">Verify documented opt-in</option></select></div>
      {action==='verify'?<><div className="field wide"><label htmlFor="bulk-proof">Consent evidence for all selected unverified contacts *</label><textarea id="bulk-proof" name="consent_evidence" required minLength={8} maxLength={1900} rows={3} placeholder="Actual opt-in source, date and record reference covering each contact"/></div><label className="broadcast-check wide"><input type="checkbox" name="confirm_consent" value="yes" required/> I have documented marketing opt-in for every selected unverified contact. Unsubscribed contacts will be skipped.</label></>:<div className="field"><label htmlFor="bulk-group">Contact group *</label><select id="bulk-group" name="target_group" required defaultValue=""><option value="" disabled>Choose group</option>{groups.map(g=><option key={g.tag} value={g.tag}>{g.name}</option>)}</select></div>}</div>
      <AsyncButton className="button" disabled={count===0||count>10000} confirm={{title:'Apply bulk action',body:`Apply this action to ${count} selected contacts? No email will be sent.`,action:'Apply'}}>Apply to {count} contacts</AsyncButton>
    </div>
    <div className="broadcast-scroll"><DataTable wide={['Company', 'Email', 'Groups']}><thead><tr><th><input type="checkbox" aria-label="Select all contacts on this page" checked={all||pageChecked} onChange={e=>{setAll(false);setSelected(e.target.checked?rows.map(r=>r.id):[])}}/></th><th>Company</th><th>PIC</th><th>Email</th><th>Groups</th><th>Consent</th><th></th></tr></thead><tbody>
    {rows.length?rows.map(r=><tr key={r.id}><td><input type="checkbox" aria-label={`Select ${r.email}`} name="contact_id" value={r.id} checked={all||selected.includes(r.id)} onChange={()=>toggle(r.id)}/></td><td>{r.company||'-'}</td><td>{r.pic||'-'}</td><td>{r.email}</td><td><div className="broadcast-tags">{r.tags.map(t=><span key={t}>{groupNames.get(t)||t}</span>)}</div></td><td><span className={`broadcast-consent ${r.consent}`}>{r.consent}</span></td><td><a href={`/admin/broadcast/contacts/${r.id}`}>Edit</a></td></tr>):<tr><td colSpan={7}>No matching contacts.</td></tr>}
    </tbody></DataTable></div>
  </PendingForm>
}
