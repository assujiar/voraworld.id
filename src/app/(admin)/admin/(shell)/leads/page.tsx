import { Sheet } from '@/components/admin/Sheet'
import { DataTable } from '@/components/admin/DataTable'
import { LEAD_STATUSES } from '@/server/lead-constants'
import { AdminPage, ListLoad, day, type Notices } from '@/components/admin/AdminPage'
import { many, searchClause } from '@/server/data'
import { AsyncButton } from '@/components/feedback/AsyncButton'
import { StepForm } from '@/components/feedback/StepForm'
import { LEAD_LABEL, PRIORITY_LABEL, label } from '@/server/finance/labels'

export default async function Leads({ searchParams }: { searchParams: Promise<Notices & { q?: string; status?: string }> }) {
  const sp = await searchParams
  const q = (sp.q ?? '').trim().slice(0, 120)
  const status = LEAD_STATUSES.includes(sp.status ?? '') ? sp.status! : ''
  return (
    <AdminPage heading="Leads" sp={sp}>
      <div className="admin-panel">
        <StepForm className="inline-actions list-filter">
          <input placeholder="Search name, company, email" name="q" defaultValue={q} />
          <Sheet kind="filter" label="Filter" active={status ? 1 : 0}>
            <select name="status" defaultValue={status}><option value="">All status</option>{LEAD_STATUSES.map((s) => <option key={s} value={s}>{label(LEAD_LABEL, s)}</option>)}</select>
            <AsyncButton className="button">Filter</AsyncButton>
          </Sheet>
          <a className="button-outline" href="/admin/leads.csv">Export CSV</a>
        </StepForm>
        <ListLoad filters={[q, status]} what="leads" columns={6}><LeadRows q={q} status={status} /></ListLoad>
      </div>
    </AdminPage>
  )
}

async function LeadRows({ q, status }: { q: string; status: string }) {
  const clause = await searchClause(q, ['name', 'company', 'email'])
  const rows = await many('leads', (f) => (status ? (clause ? f.or(clause) : f).eq('status', status) : clause ? f.or(clause) : f).order('id', { ascending: false }), 'id,reference,name,company,email,type,status,priority,created_at', 250)
  return (
      <DataTable title="Lead" wide={['Reference']}><thead><tr><th>Reference</th><th>Lead</th><th>Type</th><th>Created</th><th>Pipeline</th><th>Priority</th></tr></thead><tbody>
          {rows.length ? rows.map((r) => (
            <tr key={r.id as number}>
              <td>{(r.reference as string) || `Legacy #${r.id}`}</td>
              <td><a href={`/admin/leads/${r.id}`}>{r.name as string}</a><br /><small>{(r.company as string) || (r.email as string)}</small></td>
              <td>{r.type as string}</td><td>{day(r.createdAt as Date)}</td><td><span className="status">{label(LEAD_LABEL, r.status)}</span></td><td>{label(PRIORITY_LABEL, r.priority)}</td>
            </tr>
          )) : <tr><td colSpan={6}>No matching leads.</td></tr>}
        </tbody></DataTable>
  )
}
