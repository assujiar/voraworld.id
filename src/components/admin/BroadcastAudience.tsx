'use client'
import { createContext, useContext, useState, type ReactNode } from 'react'
import { AsyncButton } from '@/components/feedback/AsyncButton'
import type { BroadcastGroup } from '@/server/broadcast/groups'
const AudienceContext=createContext<{tag:string;setTag:(tag:string)=>void}|null>(null)
export function BroadcastAudienceProvider({initial,children}:{initial:string;children:ReactNode}){
  const [tag,setTag]=useState(initial)
  return <AudienceContext.Provider value={{tag,setTag}}>{children}</AudienceContext.Provider>
}
export function BroadcastAudience({groups,initial,eligible,total}:{groups:BroadcastGroup[];initial:string;eligible:number;total:number}){
  const context=useContext(AudienceContext)
  const tag=context?.tag??initial
  const setTag=context?.setTag??(()=>{})
  const group=groups.find(g=>g.tag===tag)
  return <div className="field"><label htmlFor="broadcast-audience">Audience group</label><select id="broadcast-audience" name="audience_tag" value={tag} onChange={e=>setTag(e.target.value)}><option value="">All subscribed contacts</option>{groups.map(g=><option key={g.tag} value={g.tag}>{g.name} ({g.eligible} eligible)</option>)}{initial&&!groups.some(g=>g.tag===initial)?<option value={initial} disabled>{initial} (missing group)</option>:null}</select><p className="mini muted" aria-live="polite">{tag?(group?.eligible??0):eligible} eligible of {tag?(group?.total??0):total} contacts. Save draft to apply this audience.</p></div>
}

export function BroadcastLaunchButton({savedTag,eligible}:{savedTag:string;eligible:number}){
  const context=useContext(AudienceContext)
  const dirty=!!context&&context.tag!==savedTag
  return <AsyncButton className="button" disabled={dirty||eligible===0} confirm={{title:'Launch campaign',body:`Queue currently subscribed recipients from the saved audience (${eligible} at last count)?`,action:'Launch'}}>{dirty?'Save audience first':'Launch campaign'}</AsyncButton>
}
