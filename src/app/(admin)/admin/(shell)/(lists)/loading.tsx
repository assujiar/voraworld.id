import { ListSkeleton } from '@/components/admin/AdminPage'

/**
 * Shown at once while a screen that reads its data before it can draw anything is on the way: the overview and the lists and settings in this route group.
 * The records themselves (`[id]`) are deliberately outside the group: behind a loading boundary a record that does not exist would answer 200 instead of 404.
 */
export default function Loading() {
  return (
    <>
      <div className="admin-top"><h1 aria-hidden="true"><span className="skeleton" style={{ width: 170, height: 22, opacity: 0.5 }} /></h1></div>
      <div className="admin-panel"><ListSkeleton what="the page" columns={4} rows={7} /></div>
    </>
  )
}
