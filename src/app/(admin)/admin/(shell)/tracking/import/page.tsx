import {AdminPage,type Notices} from '@/components/admin/AdminPage'
import {requirePageUser} from '@/server/page-auth'
import ImportClient from './import-client'
export default async function Page({searchParams}:{searchParams:Promise<Notices>}){await requirePageUser();return <AdminPage heading="Bulk import & update" sp={await searchParams}><ImportClient/></AdminPage>}
