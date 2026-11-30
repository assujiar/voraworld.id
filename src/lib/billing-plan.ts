export const BILLING_TRIGGERS = { approval: 'Quotation validated / advance', pickup: 'Pickup recorded', delivered: 'Delivered with POD', date: 'Specific date', manual: 'Manual milestone' } as const
export type BillingTrigger = keyof typeof BILLING_TRIGGERS
export type BillingRow = { id: number; position: number; label: string; trigger_kind: BillingTrigger; trigger_date: string | null; basis_points: number; total_minor: number; ready: boolean; invoice_id: number | null; invoice_number: string | null; invoice_status: string | null; outstanding_minor: number | null }
export type BillingSummary = { locked: boolean; rows: BillingRow[]; billed: number; draft: number; paid: number; outstanding: number }
export type BillingInput = { label: string; trigger_kind: BillingTrigger; trigger_date: string; basis_points: number }
export function basisPoints(value: string): number {
  if (!/^\d{1,3}(?:\.\d{1,2})?$/.test(value.trim())) throw new Error('Use percentages with at most two decimal places')
  const [whole, fraction = ''] = value.trim().split('.')
  const n = Number(whole)*100+Number(fraction.padEnd(2,'0'))
  if (n<1 || n>10000) throw new Error('Each percentage must be greater than zero and no more than 100')
  return n
}
export function billingBalances(total: number, summary: Pick<BillingSummary,'billed'|'draft'|'paid'|'outstanding'>) {
  return { unbilled: total-summary.billed, unallocated: total-summary.billed-summary.draft, remaining: total-summary.paid }
}
