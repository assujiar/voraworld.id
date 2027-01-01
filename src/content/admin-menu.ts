/**
 * Sidebar categories, arranged by the work a person does. Every signed-in account has the single admin role, so every link is shown.
 * Proof of delivery lives on each delivery note, payments on each invoice, and pre-payment receipts beside the official receipts: no menu is
 * made for a screen that does not exist.
 */
export const ADMIN_MENU: Array<{ title: string; links: Array<{ label: string; href: string; icon: string }> }> = [
  { title: 'Sales & Customers', links: [{ label: 'Leads', href: '/admin/leads', icon: 'inbox' }, { label: 'Customers', href: '/admin/customers', icon: 'users' }, { label: 'Quotations', href: '/admin/quotations', icon: 'file-text' }, { label: 'Email Broadcast', href: '/admin/broadcast', icon: 'megaphone' }] },
  { title: 'VORA Virtual Agent', links: [{ label: 'AI Settings', href: '/admin/agent-settings', icon: 'bot' }, { label: 'Knowledge Base', href: '/admin/agent-knowledge', icon: 'book-open' }, { label: 'Agent Contacts', href: '/admin/agent-contacts', icon: 'contact' }] },
  { title: 'Delivery', links: [{ label: 'Shipment Overview', href: '/admin/tracking', icon: 'radar' }, { label: 'Shipment Management', href: '/admin/deliveries', icon: 'truck' }, { label: 'Tracking Statuses', href: '/admin/tracking/statuses', icon: 'list-checks' }, { label: 'Bulk Import & Update', href: '/admin/tracking/import', icon: 'file-up' }] },
  { title: 'Finance', links: [
    { label: 'Invoices & Payments', href: '/admin/invoices', icon: 'receipt-text' }, { label: 'Receipts', href: '/admin/receipts', icon: 'receipt' }, { label: 'Bank Accounts', href: '/admin/bank-accounts', icon: 'landmark' },
  ] },
  { title: 'Documents', links: [{ label: 'Letters, Agreements & Seals', href: '/admin/documents', icon: 'files' }, { label: 'Verification & Signing', href: '/admin/signing', icon: 'signature' }, { label: 'Signers', href: '/admin/signers', icon: 'user-check' }] },
  { title: 'Website & Content', links: [
    { label: 'Pages & Sections', href: '/admin/pages', icon: 'layout-template' }, { label: 'Articles', href: '/admin/articles', icon: 'newspaper' }, { label: 'FAQs', href: '/admin/faq', icon: 'circle-question-mark' },
    { label: 'Media Library', href: '/admin/media', icon: 'image' }, { label: 'Navigation', href: '/admin/navigation', icon: 'navigation' }, { label: 'Coverage', href: '/admin/coverage', icon: 'map' },
    { label: 'SEO & Redirects', href: '/admin/seo', icon: 'globe' },
  ] },
  { title: 'Settings', links: [
    { label: 'Company Information', href: '/admin/settings', icon: 'settings' }, { label: 'Email & Notifications', href: '/admin/mail', icon: 'mail' }, { label: 'Push Notifications', href: '/admin/notifications', icon: 'bell' }, { label: 'Activity Log', href: '/admin/audit', icon: 'history' },
  ] },
]

/** The bar at the bottom of a phone: the screens opened all day. Everything else is one tap further, under Menu. */
export const ADMIN_TABS = [
  { label: 'Overview', href: '/admin', icon: 'house' }, { label: 'Leads', href: '/admin/leads', icon: 'inbox' },
  { label: 'Shipments', href: '/admin/deliveries', icon: 'truck' }, { label: 'Invoices', href: '/admin/invoices', icon: 'receipt-text' },
]
