import { Sheet } from '@/components/admin/Sheet'
import { DataTable } from '@/components/admin/DataTable'
import { AdminPage, Back, type Notices, fmt } from '@/components/admin/AdminPage'
import { count, many, slice } from '@/server/data'
import { PendingForm } from '@/components/feedback/scope'
import { AsyncButton } from '@/components/feedback/AsyncButton'
import { saveBroadcastSettingsAction, importBroadcastCsvAction, dispatchBroadcastAction, createBroadcastGroupAction } from '@/actions/broadcast'

import { contactFilters, contactBuild, listBroadcastGroups } from '@/server/broadcast/groups'
import { BroadcastContactTable } from '@/components/admin/BroadcastContactTable'

export default async function BroadcastHome({ searchParams }: { searchParams: Promise<Notices & {q?:string;page?:string;consent?:string;group?:string}> }) {
  const sp=await searchParams
  const q=String(sp.q||'').trim().slice(0,100)
  const page=Math.min(9999,Math.max(1,Number.parseInt(sp.page||'1',10)||1))
  const filters=contactFilters(q,String(sp.consent||'all'),String(sp.group||''))
  const build=await contactBuild(filters)
  const [setting,contactsTotal,eligible,totalCampaigns,campaigns,contacts,groups,matched]=await Promise.all([
    many('broadcast_settings',f=>f.eq('id',1),'enabled,max_per_hour',1),
    count('broadcast_contacts'),count('broadcast_contacts',f=>f.eq('consent_status','subscribed')),
    count('broadcast_campaigns'),
    many('broadcast_campaigns',f=>f.order('id',{ascending:false}),'id,name,subject,status,scheduled_at,created_at',30),
    slice('broadcast_contacts',build,'id,company_name,pic_name,email,business_category,tags,consent_status',((page-1)*75),75),
    listBroadcastGroups(),count('broadcast_contacts',build),
  ])
  const settings=setting[0]
  const qs=new URLSearchParams({q:filters.q,consent:filters.consent,group:filters.group}).toString()
  const back=`/admin/broadcast?${qs}&page=${page}`
  return <AdminPage heading="Email Marketing & Broadcast" sp={sp} newHref="/admin/broadcast/new" newLabel="New campaign">
    <div className="broadcast-summary">
      <div className="admin-panel"><strong>{contactsTotal}</strong><span>Contacts</span></div>
      <div className="admin-panel"><strong>{eligible}</strong><span>Subscribed</span></div>
      <div className="admin-panel"><strong>{totalCampaigns}</strong><span>Campaigns</span></div>
      <div className="admin-panel"><strong>{Number(settings?.maxPerHour ?? 30)}/h</strong><span>Global send cap</span></div>
    </div>
    <div className="admin-panel"><h3>Campaigns</h3>
      <p className="mini muted">Campaigns use the subscribed contact list at launch. Promotional mail has its own delivery queue and rate limit.</p>
      <div className="broadcast-scroll"><DataTable><thead><tr><th>Campaign</th><th>Status</th><th>Scheduled (WIB)</th><th>Created</th></tr></thead><tbody>
        {campaigns.length?campaigns.map(c=><tr key={c.id as number}><td><a href={`/admin/broadcast/${c.id}`}>{c.name as string}</a><br/><small>{c.subject as string}</small></td><td>{c.status as string}</td><td>{c.scheduledAt?fmt(new Date(c.scheduledAt as string)):''}</td><td>{fmt(new Date(c.createdAt as string))}</td></tr>):<tr><td colSpan={4}>No campaigns yet.</td></tr>}
      </tbody></DataTable></div>
    </div>
    <div className="admin-panel"><div className="inline-actions"><h3>Contacts</h3><a className="button-outline" href="/admin/broadcast/contacts/new">+ Add contact</a></div>
      <p className="mini muted">Contacts are separate from customer/lead records. A contact needs documented opt-in evidence before it can receive promotional mail. Unverified contacts never enter the queue.</p>
      <details className="broadcast-groups"><summary><strong>Contact groups ({groups.length})</strong></summary><PendingForm action={createBroadcastGroupAction}><Back to={back}/><div className="inline-actions"><input name="group_name" maxLength={100} required placeholder="New group name" aria-label="New group name"/><AsyncButton className="button-outline">Create group</AsyncButton></div></PendingForm><div className="broadcast-tags">{groups.map(g=><a className="button-outline" key={g.tag} href={`?group=${encodeURIComponent(g.tag)}`}>{g.name} · {g.eligible}/{g.total}</a>)}</div></details>
      <form method="get" className="broadcast-filters"><div className="field"><label htmlFor="contact-q">Search contacts</label><input id="contact-q" name="q" defaultValue={q} placeholder="Company, PIC or email"/></div><Sheet kind="filter" label="Filter" active={(filters.consent!=='all'?1:0)+(filters.group?1:0)}><div className="field"><label htmlFor="contact-status">Consent status</label><select id="contact-status" name="consent" defaultValue={filters.consent}><option value="all">All statuses</option><option value="subscribed">Verified / subscribed</option><option value="unverified">Unverified</option><option value="unsubscribed">Unsubscribed</option></select></div><div className="field"><label htmlFor="contact-group">Group</label><select id="contact-group" name="group" defaultValue={filters.group}><option value="">All groups</option>{groups.map(g=><option key={g.tag} value={g.tag}>{g.name}</option>)}{filters.group&&!groups.some(g=>g.tag===filters.group)?<option value={filters.group}>{filters.group}</option>:null}</select></div><AsyncButton className="button-outline">Filter</AsyncButton><a href="/admin/broadcast" className="button-outline">Reset</a></Sheet></form>
      <p className="mini muted">{matched} matching contacts. Select a page or all matching contacts across pages.</p>
      <BroadcastContactTable key={`${back}|${matched}|${sp.notice||''}|${sp.error||''}`} rows={contacts.map(c=>({id:Number(c.id),company:String(c.companyName||''),pic:String(c.picName||''),email:String(c.email||''),tags:c.tags as string[],consent:String(c.consentStatus)}))} groups={groups} filters={filters} total={matched} back={back}/>
      <div className="inline-actions" style={{marginTop:12}}>
        {page>1?<a className="button-outline" href={`?${qs}&page=${page-1}`}>Previous</a>:null}
        <span className="mini muted">Page {page} of {Math.max(1,Math.ceil(matched/75))}</span>
        {page*75<matched?<a className="button-outline" href={`?${qs}&page=${page+1}`}>Next</a>:null}
      </div>
      <details style={{marginTop:24}}><summary><strong>Import contacts (CSV)</strong></summary>
        <p className="mini muted">Excel can export CSV UTF-8. Required header: email. Optional headers: company_name, pic_name, position, phone, country, business_category, tags, source, consent_status, consent_evidence. Use comma-separated tags. Existing emails are skipped; no status is overwritten. Default consent status: unverified. Maximum 5,000 rows per file.</p>
        <a href="/static/downloads/vora-broadcast-contacts-template.csv" download>Download CSV template</a>
        <PendingForm action={importBroadcastCsvAction}><Back to="/admin/broadcast"/><div className="field"><label>CSV UTF-8 file</label><input name="csv" type="file" accept=".csv,text/csv" required/></div><AsyncButton className="button-outline">Import contacts</AsyncButton></PendingForm>
      </details>
    </div>
    <div className="admin-panel"><h3>Broadcast settings & dispatcher</h3>
      <p className="mini muted">The rate cap is enforced globally in the database over the previous rolling 60 minutes. SMTP must be enabled under <a href="/admin/mail">Email & Notifications</a>. An external scheduler must call the broadcast endpoint for automated delivery.</p>
      <PendingForm action={saveBroadcastSettingsAction}><Back to="/admin/broadcast"/>
        <div className="inline-actions"><div className="field"><label>Global limit / 60 min</label><input type="number" min={1} max={300} name="max_per_hour" defaultValue={settings?.maxPerHour as number ?? 30} required/></div>
          <label className="field" style={{alignSelf:'center'}}><span>Enable marketing delivery</span><input type="checkbox" name="enabled" defaultChecked={settings?.enabled as boolean ?? false}/></label></div>
        <AsyncButton className="button">Save settings</AsyncButton>
      </PendingForm>
      <PendingForm action={dispatchBroadcastAction} style={{marginTop:16}}><Back to="/admin/broadcast"/><AsyncButton className="button-outline">Process up to 5 queued emails now</AsyncButton></PendingForm>
    </div>
  </AdminPage>
}
