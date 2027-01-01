'use client'
import { usePathname } from 'next/navigation'
import { ADMIN_MENU } from '@/content/admin-menu'
import { Icon } from './Icon'

/** Screens whose address does not say which list they belong to. */
const PARENT: Array<[RegExp, string]> = [[/^\/admin\/prepayment-receipts\//, '/admin/receipts'], [/^\/admin\/broadcast\/contacts\//, '/admin/broadcast']]
const TOP = new Set(['/admin', ...ADMIN_MENU.flatMap((g) => g.links.map((l) => l.href))])

/** The screen one level up, or null on a screen the menu opens directly. */
export function parentOf(path: string): string | null {
  if (TOP.has(path)) return null
  return PARENT.find(([r]) => r.test(path))?.[1] ?? (path.replace(/\/[^/]+$/, '') || '/admin')
}

/** The back arrow of the phone's title bar (hidden on a wide screen, where the sidebar is always there). */
export function AppBack() {
  const up = parentOf(usePathname() || '/admin')
  return up ? <a className="app-back" href={up} aria-label="Back"><Icon name="chevron-left" size={26} /></a> : null
}
