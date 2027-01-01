/** What an administrator can be notified about on a phone or computer. Each device can switch any of them off. */
export const PUSH_TOPICS = [
  { key: 'rfq', label: 'Quotation requests', hint: 'A visitor sends the request-a-quote form' },
  { key: 'lead', label: 'Enquiries', hint: 'The contact form, or a handover from VORA Virtual Agent' },
  { key: 'agent_chat', label: 'VORA Agent chats', hint: 'A visitor leaves their details and starts a chat' },
  { key: 'quotation_approved', label: 'Signed quotations', hint: 'A customer uploads the signed and stamped quotation' },
  { key: 'delivery_received', label: 'Proof of delivery', hint: 'A receiver signs for the goods' },
] as const
export type PushTopic = (typeof PUSH_TOPICS)[number]['key']
export const isPushTopic = (v: unknown): v is PushTopic => PUSH_TOPICS.some((t) => t.key === v)
