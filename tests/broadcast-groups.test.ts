import { describe, expect, it } from 'vitest'
import { sql } from './helpers/db'

describe('broadcast contact groups',()=>{
  it('keeps opt-outs, requires evidence, groups contacts without changing consent, and launches only subscribed group members',async()=>{
    const tag=`test-group-${Math.random().toString(36).slice(2)}`
    const ids:number[]=[]
    let campaign:number|undefined
    try {
      await sql`INSERT INTO broadcast_contact_groups(tag,name) VALUES(${tag},${tag})`
      for(const status of ['unverified','unsubscribed','unverified']){
        const [c]=await sql`INSERT INTO broadcast_contacts(email,consent_status,unsubscribed_at) VALUES(${`${tag}-${ids.length}@example.com`},${status},CASE WHEN ${status}='unsubscribed' THEN now() ELSE NULL END) RETURNING id`
        ids.push(Number(c.id))
      }
      const selected=sql.array(ids.slice(0,2))
      const [added]=await sql`SELECT broadcast_bulk_contacts(${selected}::bigint[],'add_group',${tag},'',NULL) AS result`
      expect(added.result.changed).toBe(2)
      await expect(sql`SELECT broadcast_bulk_contacts(${selected}::bigint[],'verify','','',1)`).rejects.toThrow()
      const [verified]=await sql`SELECT broadcast_bulk_contacts(${sql.array(ids)}::bigint[],'verify','','Documented opt-in test fixture',1) AS result`
      expect(verified.result.changed).toBe(2)
      expect(verified.result.skipped).toBe(1)
      const [group]=await sql`SELECT broadcast_group_list() AS groups`
      expect(group.groups.find((g:{tag:string})=>g.tag===tag)).toMatchObject({total:2,eligible:1})
      const [c]=await sql`INSERT INTO broadcast_campaigns(name,subject,html,audience_tag) VALUES(${tag},'Test','<p>Test</p>',${tag}) RETURNING id`
      campaign=Number(c.id)
      const [launch]=await sql`SELECT broadcast_launch(${campaign}::bigint) AS n`
      expect(launch.n).toBe(1)
      const [delivery]=await sql`SELECT contact_id FROM broadcast_deliveries WHERE campaign_id=${campaign}`
      expect(Number(delivery.contactId)).toBe(ids[0])
      await sql`SELECT broadcast_bulk_contacts(${selected}::bigint[],'remove_group',${tag},'',NULL)`
      const [empty]=await sql`SELECT broadcast_group_list() AS groups`
      expect(empty.groups.find((g:{tag:string})=>g.tag===tag)).toMatchObject({total:0,eligible:0})
    }finally{
      if(campaign) await sql`DELETE FROM broadcast_campaigns WHERE id=${campaign}`
      if(ids.length) await sql`DELETE FROM broadcast_contacts WHERE id=ANY(${sql.array(ids)}::bigint[])`
      await sql`DELETE FROM broadcast_contact_groups WHERE tag=${tag}`
    }
  })
})
