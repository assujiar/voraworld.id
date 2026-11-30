import { rpc, searchClause, type Build } from '@/server/data'

export const consentFilters = ['all','subscribed','unverified','unsubscribed'] as const
export type ContactFilter = { q: string; consent: string; group: string }
export type BroadcastGroup = { tag: string; name: string; total: number; eligible: number }
export function contactFilters(q: string, consent: string, group: string): ContactFilter {
  return { q:q.trim().slice(0,100), consent:(consentFilters as readonly string[]).includes(consent)?consent:'all', group:group.trim().slice(0,100) }
}
export async function contactBuild(filters: ContactFilter): Promise<Build> {
  const clause=await searchClause(filters.q,['company_name','pic_name','email','country','business_category'])
  return f=>{
    if(clause) f=f.or(clause)
    if(filters.consent!=='all') f=f.eq('consent_status',filters.consent)
    if(filters.group) f=f.contains('tags',[filters.group])
    return f.order('id',{ascending:false})
  }
}
export const listBroadcastGroups=()=>rpc<BroadcastGroup[]>('broadcast_group_list')
