export type RevisionMode = 'edit'|'recreate'
export function canReviseQuotation(status: unknown, validUntil: unknown, today: string, mode: RevisionMode): boolean {
  return mode==='edit' ? status==='draft' : status==='rejected'||status==='void'||(['issued','awaiting_approval'].includes(String(status)) && typeof validUntil==='string' && validUntil<today)
}
export function canReviseInvoice(status: unknown, mode: RevisionMode): boolean {return mode==='edit'?status==='draft':status==='void'}
export function renewedDate(start: string, end: string, today: string): string {
  const duration=Date.parse(end)-Date.parse(start)
  return new Date(Date.parse(today)+Math.max(0,Number.isFinite(duration)?duration:0)).toISOString().slice(0,10)
}
