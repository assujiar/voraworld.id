import { normalizeTracking, TRACKING_NUMBER } from './format'
export function shipmentTime(value:string,optional=false):string|null {
 const v=value.trim()
 if(!v&&optional)return null
 const m=/^(\d{4})-(\d{2})-(\d{2})[T ](\d{2}):(\d{2})(?::(\d{2}))?(Z|[+-]\d{2}:\d{2})?$/.exec(v)
 if(!m)throw new Error('Use YYYY-MM-DD HH:mm (WIB) or ISO timestamp with offset')
 const [y,mo,d,h,mi,sec]=m.slice(1,7).map(Number);const check=new Date(Date.UTC(y,mo-1,d,h,mi,sec||0))
 if(check.getUTCFullYear()!==y||check.getUTCMonth()!==mo-1||check.getUTCDate()!==d||h>23||mi>59||(sec||0)>59)throw new Error('Invalid date/time')
 const iso=new Date(`${m[1]}-${m[2]}-${m[3]}T${m[4]}:${m[5]}:${m[6]||'00'}${m[7]||'+07:00'}`)
 if(!Number.isFinite(iso.getTime()))throw new Error('Invalid time zone')
 return iso.toISOString()
}
export const csvCell=(v:unknown)=>'"'+String(v??'').replace(/^[\s]*[=+\-@\t\r]/,x=>"'"+x).replace(/"/g,'""')+'"'
export function parseCSV(text:string):string[][] {
 const s=text.replace(/^\uFEFF/,'');const out:string[][]=[];let row:string[]=[],cell='',quoted=false,closed=false
 for(let i=0;i<s.length;i++){const c=s[i];if(quoted){if(c==='"'&&s[i+1]==='"'){cell+='"';i++}else if(c==='"'){quoted=false;closed=true}else cell+=c;continue}
  if(closed&&c!==','&&c!=='\r'&&c!=='\n')throw new Error('Unexpected text after quoted CSV cell')
  if(c==='"'){if(cell)throw new Error('Unexpected quote');quoted=true}else if(c===','){row.push(cell);cell='';closed=false}else if(c==='\r'||c==='\n'){if(c==='\r'&&s[i+1]==='\n')i++;row.push(cell);if(row.some(v=>v.trim()))out.push(row);row=[];cell='';closed=false}else cell+=c
 }
 if(quoted)throw new Error('Unclosed CSV quote');row.push(cell);if(row.some(v=>v.trim()))out.push(row);return out
}
export const IMPORT_HEADERS=['tracking_number','status_code','event_time','location','public_remarks','internal_remarks','public_visible','notify','eta','shipment_visible']
export function normalizeImport(rows:string[][]){
 if(rows.length<2||rows.length>201)throw new Error('Import must contain 1–200 rows')
 const headers=rows[0].map(v=>v.trim().toLowerCase().replace(/\s+/g,'_'))
 if(new Set(headers).size!==headers.length||!IMPORT_HEADERS.slice(0,3).every(h=>headers.includes(h))||headers.some(h=>!IMPORT_HEADERS.includes(h)))throw new Error('Invalid column names; use the supplied template')
 return rows.slice(1).map((row,i)=>{try{
  if(row.length!==headers.length)throw new Error('Incorrect number of columns')
  const get=(h:string)=>String(row[headers.indexOf(h)]??'').trim();const number=normalizeTracking(get('tracking_number')),status_code=get('status_code').toUpperCase();if(!TRACKING_NUMBER.test(number))throw new Error('Invalid tracking number')
  if(!/^[A-Z][A-Z0-9_]{1,39}$/.test(status_code))throw new Error('Invalid status code')
  const checked=(h:string)=>{const v=get(h).toLowerCase();if(!['','true','false','yes','no','1','0'].includes(v))throw new Error('Invalid '+h);return ['true','yes','1'].includes(v)}
  const location=get('location'),public_remarks=get('public_remarks'),internal_remarks=get('internal_remarks');if(location.length>120||public_remarks.length>500||internal_remarks.length>2000)throw new Error('Text field too long')
  return {number,status_code,event_at:shipmentTime(get('event_time'))!,location,public_remarks,internal_remarks,public_visible:checked('public_visible'),notify_requested:checked('notify'),...((get('eta')||get('shipment_visible'))?{metadata:{...(get('eta')?{eta:shipmentTime(get('eta'))}:{}),...(get('shipment_visible')?{tracking_visible:checked('shipment_visible')}:{})}}:{})}
 }catch(e){throw new Error(`Row ${i+2}: ${e instanceof Error?e.message:e}`)}})
}
