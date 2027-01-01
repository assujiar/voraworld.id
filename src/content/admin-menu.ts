/**
 * Sidebar categories, arranged by the work a person does. Every signed-in account has the single admin role, so every link is shown.
 * Proof of delivery lives on each delivery note, payments on each invoice, and pre-payment receipts beside the official receipts: no menu is
 * made for a screen that does not exist.
 */
export const ADMIN_MENU: Array<{ title: string; links: Array<{ label: string; href: string }> }> = [
  { title: 'Sales & Customers', links: [{ label: 'Leads', href: '/admin/leads' }, { label: 'Customers', href: '/admin/customers' }, { label: 'Quotations', href: '/admin/quotations' }, { label: 'Email Broadcast', href: '/admin/broadcast' }] },
  { title: 'VORA Virtual Agent', links: [{ label: 'AI Settings', href: '/admin/agent-settings' }, { label: 'Knowledge Base', href: '/admin/agent-knowledge' }, { label: 'Agent Contacts', href: '/admin/agent-contacts' }] },
  { title: 'Delivery', links: [{ label: 'Shipment Overview', href: '/admin/tracking' }, { label: 'Shipment Management', href: '/admin/deliveries' }, { label: 'Tracking Statuses', href: '/admin/tracking/statuses' }, { label: 'Bulk Import & Update', href: '/admin/tracking/import' }] },
  { title: 'Finance', links: [
    { label: 'Invoices & Payments', href: '/admin/invoices' }, { label: 'Receipts', href: '/admin/receipts' }, { label: 'Bank Accounts', href: '/admin/bank-accounts' },
  ] },
  { title: 'Documents', links: [{ label: 'Letters, Agreements & Seals', href: '/admin/documents' }, { label: 'Verification & Signing', href: '/admin/signing' }, { label: 'Signers', href: '/admin/signers' }] },
  { title: 'Website & Content', links: [
    { label: 'Pages & Sections', href: '/admin/pages' }, { label: 'Articles', href: '/admin/articles' }, { label: 'FAQs', href: '/admin/faq' },
    { label: 'Media Library', href: '/admin/media' }, { label: 'Navigation', href: '/admin/navigation' }, { label: 'Coverage', href: '/admin/coverage' },
    { label: 'SEO & Redirects', href: '/admin/seo' },
  ] },
  { title: 'Settings', links: [
    { label: 'Company Information', href: '/admin/settings' }, { label: 'Email & Notifications', href: '/admin/mail' }, { label: 'Push Notifications', href: '/admin/notifications' }, { label: 'Activity Log', href: '/admin/audit' },
  ] },
]
