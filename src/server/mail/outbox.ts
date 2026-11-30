import { insert, many, one, rpc, toRows, update, upsert } from '../data'
import { emailAddress } from './address'
import { getMailConfig } from './config'
import { cleanEmailHtml } from './sanitize-email'
import { renderTemplate } from './template'
import { send, type Attachment } from './transport'
import { publicBaseUrl,PRODUCTION_ORIGIN } from '../env'
import type { DocumentKind } from '../verification'
import { resolveVerifyLinks, withVerificationLinks, type VerifyLink } from './verification-links'

export interface EnqueueOptions {
  attachmentKind?: 'invoice' | 'receipt' | 'quotation' | 'prepayment' | 'delivery' | 'pod'; attachmentId?: number; force?: boolean; dedupeKey?: string
  /** Documents this message is about, when it carries no attachment: their verification links are added to the message if the template lacks them. */
  verify?: Array<{ kind: DocumentKind; id: number }>
}

/** The verification links a message must carry: those the caller names, those in its context, and those of its attachments. */
async function linksFor(context: Record<string, unknown>, docs: Array<{ kind: DocumentKind; id: number }>): Promise<VerifyLink[]> {
  const out: VerifyLink[] = []
  for (const key of ['verify_url', 'prepayment_verify_url']) if (typeof context[key] === 'string' && context[key]) out.push({ label: key === 'verify_url' ? String(context.document_number ?? '') : String(context.prepayment_number ?? ''), url: context[key] as string })
  return [...out, ...(await resolveVerifyLinks(docs, publicBaseUrl()))]
}
export const MAX_ATTEMPTS = 5
const LEASE_MINUTES = 10

/** Queues a message if SMTP is enabled and the event's rule is on. `dedupeKey` makes the call idempotent. */
export async function enqueue(event: string, recipient: string, context: Record<string, unknown>, opts: EnqueueOptions = {}) {
  const rule = await one('email_rules', (q) => q.eq('key', event), 'enabled')
  if (!opts.force && !rule?.enabled) return null
  const conf = await getMailConfig()
  if (!conf?.enabled) return null
  const to = emailAddress(recipient)
  const rendered = await renderTemplate(event, context)
  const { subject } = rendered
  let html = withVerificationLinks(rendered.html, await linksFor(context, [...(opts.verify ?? []), ...(opts.attachmentKind && opts.attachmentId ? [{ kind: opts.attachmentKind as DocumentKind, id: opts.attachmentId }] : [])]), publicBaseUrl())
  // Existing customized POD templates keep their wording. Append the canonical tracking link if absent.
  if (event === 'delivery_received_customer' && typeof context.tracking_url === 'string' && !html.includes(context.tracking_url) && (await one('settings', q => q.eq('key','shipment_tracking_enabled'),'value'))?.value === 'true') {
    const url = new URL(context.tracking_url)
    if ([new URL(publicBaseUrl()).origin, PRODUCTION_ORIGIN].includes(url.origin) && /^\/(en|id)\/track$/.test(url.pathname) && /^#number=DLV-VORA-[A-Z0-9-]+$/.test(url.hash)) {
      html += `<p>Tracking number: <strong>${url.hash.slice(8)}</strong><br><a href="${url.href}">Track &amp; Trace / Lacak pengiriman</a></p>`
    }
  }
  // Share the optional reference credential only with the authorized transactional shipment recipients.
  if (['delivery_received_customer','shipment_milestone'].includes(event) && typeof context.shipment_reference==='string' && context.shipment_reference && typeof context.reference_access_code==='string' && /^[a-f0-9]{32}$/.test(context.reference_access_code) && !html.includes(context.reference_access_code) && (await one('settings',q=>q.eq('key','shipment_tracking_enabled'),'value'))?.value==='true') {
    const ref=context.shipment_reference.replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;').replace(/"/g,'&quot;').replace(/'/g,'&#39;')
    html+=cleanEmailHtml(`<p>Shipment reference / Referensi pengiriman: <strong>${ref}</strong><br>Reference access code / Kode akses: <strong>${context.reference_access_code}</strong></p>`)
  }
  if (opts.dedupeKey) {
    const prior = await one('email_jobs', (q) => q.eq('dedupe_key', opts.dedupeKey!), 'id,status')
    if (prior) return prior as { id: number; status: string }
  }
  const row = { event, recipient: to, subject, html, attachment_kind: opts.attachmentKind ?? null, attachment_id: opts.attachmentId ?? null, status: 'queued', attempts: 0, dedupe_key: opts.dedupeKey ?? null }
  if (!opts.dedupeKey) return (await insert('email_jobs', row))[0] as { id: number; status: string }
  // Two requests with the same dedupe key at once: the unique index keeps one row (the other insert is ignored) and both get that one back.
  const [created] = await upsert('email_jobs', row, 'dedupe_key', true)
  return (created ?? (await one('email_jobs', (q) => q.eq('dedupe_key', opts.dedupeKey!), 'id,status'))) as { id: number; status: string }
}

export interface DispatchResult { sent: number; failed: number; reason?: string }

const ATTACHMENT_TABLE = { invoice: 'invoices', receipt: 'receipts', quotation: 'quotations', prepayment: 'prepayment_receipts' } as const
export type AttachmentKind = keyof typeof ATTACHMENT_TABLE

/** Queues ONE message that carries several attachments, all or nothing, once per `dedupeKey`. The same rules as `enqueue`: SMTP on, the event's rule on. */
export async function enqueueWithAttachments(event: string, recipient: string, context: Record<string, unknown>, attachments: Array<{ kind: AttachmentKind; id: number }>,
  opts: { dedupeKey: string; force?: boolean }) {
  const rule = await one('email_rules', (q) => q.eq('key', event), 'enabled')
  if (!opts.force && !rule?.enabled) return null
  const conf = await getMailConfig()
  if (!conf?.enabled) return null
  const to = emailAddress(recipient)
  const rendered = await renderTemplate(event, context)
  const { subject } = rendered
  const html = withVerificationLinks(rendered.html, await linksFor(context, attachments.map((a) => ({ kind: a.kind, id: a.id }))), publicBaseUrl())
  return rpc<{ id: number; status: string; created: boolean }>('mail_enqueue', { p: { event, recipient: to, subject, html, dedupe_key: opts.dedupeKey, attachments: attachments.map((a) => ({ kind: a.kind, id: a.id })) } })
}

/** Builds the PDF to attach, refusing documents that must not be released yet. */
async function attachmentOf(kind: string, documentId: number, baseUrl: string): Promise<Attachment> {
  const { renderDocumentPdf } = await import('../pdf/documents')
  if (!(kind in ATTACHMENT_TABLE)) throw new Error('Unsupported email attachment')
  const doc = await one(ATTACHMENT_TABLE[kind as AttachmentKind], (q) => q.eq('id', documentId))
  if (!doc || ['void', 'draft', 'pending_stamp', 'pending_confirmation'].includes(doc.status as string)) throw new Error('Attachment is not eligible for sending')
  if (kind === 'receipt') {
    const payment = await one('payments', (q) => q.eq('id', doc.paymentId as number), 'status')
    if (payment?.status !== 'recorded') throw new Error('Receipt payment not confirmed')
    if (doc.stampRequired && !doc.stampStorageKey) throw new Error('Required e-meterai not uploaded')
  }
  if (kind === 'prepayment' && doc.stampRequired && !doc.stampStorageKey) throw new Error('Required e-meterai not uploaded')
  const ver = await one('document_verification_tokens', (q) => q.eq('kind', kind).eq('document_id', documentId).order('id'), 'revoked')
  if (!ver || ver.revoked) throw new Error('Verification token missing or revoked')
  return { filename: `${doc.number}.pdf`, content: await renderDocumentPdf(kind as 'invoice', documentId, baseUrl) }
}

/**
 * The attachments of a message: those of its own list (a package) or its single one. EVERY attachment must be ready: if one is not, nothing is
 * sent and the message is retried later - a package is never sent half.
 */
async function attachmentsFor(job: { id: number; attachmentKind: string | null; attachmentId: number | null }, baseUrl: string): Promise<Attachment | Attachment[] | undefined> {
  const list = await many('email_job_attachments', (q) => q.eq('job_id', job.id).order('position').order('id'), 'kind,document_id')
  if (list.length) return Promise.all(list.map((a) => attachmentOf(a.kind as string, a.documentId as number, baseUrl)))
  return job.attachmentKind ? attachmentOf(job.attachmentKind, job.attachmentId as number, baseUrl) : undefined
}

/**
 * Sends due messages. Jobs are claimed atomically (see `mail_claim`), so two cron workers or an admin click can never send the same
 * message twice, and a crashed worker's jobs are picked up again.
 */
export async function dispatch(baseUrl: string, limit = 10): Promise<DispatchResult> {
  const conf = await getMailConfig()
  if (!conf?.enabled) return { sent: 0, failed: 0, reason: 'SMTP disabled' }
  const jobs = toRows('email_jobs', await rpc<unknown[]>('mail_claim', { p_limit: limit, p_lease_minutes: LEASE_MINUTES }))
  const result: DispatchResult = { sent: 0, failed: 0 }
  for (const job of [...jobs].sort((a, b) => (a.id as number) - (b.id as number))) {
    try {
      if (['delivery_received_customer','delivery_received_admin','shipment_milestone'].includes(String(job.event)) && job.dedupeKey && !(await rpc<boolean>('shipment_mail_is_valid',{p_dedupe:job.dedupeKey}))) {
        await update('email_jobs',{status:'failed',error:'Tracking event invalidated; do not retry'},q=>q.eq('id',job.id as number))
        result.failed++; continue
      }
      const attachment = await attachmentsFor(job as never, baseUrl)
      // A message that carries a document always carries its verification link, even if its template (or a job queued before this was added) has none.
      const list = await many('email_job_attachments', (q) => q.eq('job_id', job.id as number).order('position').order('id'), 'kind,document_id')
      const docs = list.length ? list.map((a) => ({ kind: a.kind as DocumentKind, id: a.documentId as number })) : job.attachmentKind ? [{ kind: job.attachmentKind as DocumentKind, id: job.attachmentId as number }] : []
      const html = withVerificationLinks(job.html as string, await resolveVerifyLinks(docs, publicBaseUrl()), publicBaseUrl())
      await send(conf, job.recipient as string, job.subject as string, html, attachment)
      await update('email_jobs', { status: 'sent', attempts: (job.attempts as number) + 1, error: '', sent_at: new Date() }, (q) => q.eq('id', job.id as number))
      result.sent++
    } catch (e) {
      const attempts = (job.attempts as number) + 1
      const message = (e instanceof Error ? e.message : String(e)).slice(0, 350)
      await update('email_jobs', {
        status: attempts >= MAX_ATTEMPTS ? 'failed' : 'retry', attempts, error: message, next_attempt_at: new Date(Date.now() + Math.min(60, 2 ** attempts) * 60_000),
      }, (q) => q.eq('id', job.id as number))
      result.failed++
    }
  }
  return result
}

/** Puts a failed or waiting message back in the queue (admin "Retry"). */
export async function retryJob(actorId: number, id: number): Promise<void> {
  await rpc('mail_retry', { p_actor: actorId, p_id: id })
}

