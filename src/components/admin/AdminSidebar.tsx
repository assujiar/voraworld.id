'use client'
import { useEffect, useState } from 'react'
import { usePathname } from 'next/navigation'
import { ADMIN_MENU, ADMIN_TABS } from '@/content/admin-menu'
import { Icon } from './Icon'
import { PHONE, useDragClose, useModal } from './Sheet'

const isActive = (path: string, href: string) => path === href || path.startsWith(href + '/')

/**
 * Grouped, collapsible menu. The category holding the current page is open. On phones the same menu is a sheet, with every category open and a search box,
 * behind the last tab of the bar at the bottom of the screen; the other tabs are the screens used all day.
 */
export function AdminSidebar({ children }: { children: React.ReactNode }) {
  const path = usePathname() || '/admin'
  const [phone, setPhone] = useState(false)
  const [open, setOpen] = useState(false)
  const [find, setFind] = useState('')
  const close = () => setOpen(false)
  const { panel, onKeyDown } = useModal(open, close)
  const drag = useDragClose(panel, close)
  useEffect(() => {
    const media = window.matchMedia(PHONE)
    const read = () => { setPhone(media.matches); if (!media.matches) setOpen(false) }
    read()
    media.addEventListener('change', read)
    return () => media.removeEventListener('change', read)
  }, [])
  useEffect(() => { setOpen(false); setFind('') }, [path])
  useEffect(() => {
    // Coming back with the phone's own back gesture shows the page as it was left: the menu must not still be over it.
    const shown = (e: PageTransitionEvent) => { if (e.persisted) setOpen(false) }
    window.addEventListener('pageshow', shown)
    return () => window.removeEventListener('pageshow', shown)
  }, [])
  const wanted = find.trim().toLowerCase()
  const groups = ADMIN_MENU.map((g) => ({ ...g, shown: g.links.filter((l) => !wanted || `${l.label} ${g.title}`.toLowerCase().includes(wanted)) }))
  const tab = ADMIN_TABS.find((t) => (t.href === '/admin' ? path === '/admin' : isActive(path, t.href) && !ADMIN_MENU.some((g) => g.links.some((l) => l.href !== t.href && l.href.length > t.href.length && isActive(path, l.href)))))
  return (
    <>
      <aside className={`admin-sidebar${open ? ' is-open' : ''}`}>
        <div className="menu-scrim" onClick={close} />
        <div className="menu-panel" id="admin-menu" ref={panel} tabIndex={open ? -1 : undefined} role={open ? 'dialog' : undefined} aria-modal={open || undefined} aria-label={open ? 'Menu' : undefined} onKeyDown={onKeyDown}>
          <a className="brand" href="/admin"><img src="/static/assets/vora-reverse.svg" alt="VORA admin" /></a>
          <div className="menu-head" {...drag}><strong>Menu</strong><button type="button" className="m-close" aria-label="Close" onClick={close}><Icon name="x" /></button></div>
          <label className="menu-find"><Icon name="search" size={19} /><span className="sr-only">Find a menu</span><input type="search" value={find} onChange={(e) => setFind(e.target.value)} placeholder="Find a menu" autoComplete="off" /></label>
          <nav onClick={(e) => { if ((e.target as HTMLElement).closest('a')) close() }}>
            <a className={path === '/admin' ? 'active menu-home' : 'menu-home'} href="/admin">Overview</a>
            {groups.map((group) => (
              <details className="menu-group" key={group.title} open={phone || group.links.some((l) => isActive(path, l.href))} hidden={!group.shown.length}>
                <summary onClick={(e) => { if (phone) e.preventDefault() }} tabIndex={phone ? -1 : undefined}>{group.title}</summary>
                {group.shown.map((l) => <a key={l.href} className={isActive(path, l.href) ? 'active' : ''} href={l.href}><Icon name={l.icon} />{l.label}</a>)}
              </details>
            ))}
            {wanted && !groups.some((g) => g.shown.length) ? <p className="menu-none">No menu is called that.</p> : null}
            <div className="menu-account">{children}</div>
          </nav>
        </div>
      </aside>
      <nav className="tabbar" aria-label="Main">
        {ADMIN_TABS.map((t) => <a key={t.href} href={t.href} className={!open && tab === t ? 'is-on' : ''} aria-current={tab === t ? 'page' : undefined}
          onClick={(e) => { if (path === t.href && !location.search) { e.preventDefault(); close(); window.scrollTo({ top: 0, behavior: 'smooth' }) } }}><Icon name={t.icon} size={24} /><span>{t.label}</span></a>)}
        <button type="button" className={`tabbar__menu${open || !tab ? ' is-on' : ''}`} aria-haspopup="dialog" aria-expanded={open} aria-controls="admin-menu" onClick={() => setOpen((o) => !o)}><Icon name="menu" size={24} /><span>Menu</span></button>
      </nav>
    </>
  )
}
