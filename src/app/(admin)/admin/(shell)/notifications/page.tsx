import { AdminPage, type Notices } from '@/components/admin/AdminPage'
import { PushPanel } from '@/components/admin/PushPanel'
import { requirePageUser } from '@/server/page-auth'
import { devicesOf, type PushDevice } from '@/server/push/devices'

// The browser offers installation once, often before React has started: the offer is kept for the button on this page.
const KEEP_INSTALL = `addEventListener('beforeinstallprompt',function(e){e.preventDefault();window.__voraInstall=e;dispatchEvent(new Event('vora-install'))})`

export default async function Notifications({ searchParams }: { searchParams: Promise<Notices> }) {
  const user = await requirePageUser()
  let devices: PushDevice[] | null = null
  try { devices = await devicesOf(user.id) } catch (e) { console.error('push devices unavailable:', e instanceof Error ? e.message : e) }
  return (
    <AdminPage heading="Push notifications" sp={await searchParams}>
      <script dangerouslySetInnerHTML={{ __html: KEEP_INSTALL }} />
      {devices ? <PushPanel initial={devices} /> : <div className="alert" role="alert">Push notifications need one database update: run <code>migrations/0048_admin_push.sql</code> in the Supabase SQL editor, then reload this page.</div>}
    </AdminPage>
  )
}
