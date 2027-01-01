'use client'
import { usePathname, useRouter } from 'next/navigation'
import { useEffect, useLayoutEffect, useRef } from 'react'
import { ADMIN_MENU, ADMIN_TABS } from '@/content/admin-menu'
import { NOT_A_PAGE } from '@/components/feedback/NavProgress'
import { PHONE } from './Sheet'

type Move = 'push' | 'pop' | 'fade'
const ROOTS = new Set([...ADMIN_TABS.map((t) => t.href), ...ADMIN_MENU.flatMap((g) => g.links.map((l) => l.href))])
/** Addresses under /admin that must be loaded whole: downloads, sign-in, and the page whose inline script has to run before React does. */
const WHOLE = /^\/admin\/(login|forgot-password|reset-password|auth|api|notifications|tracking\/export)(\/|$)/
const FRAMES: Record<Move, Keyframe[]> = {
  push: [{ transform: 'translateX(32%)', opacity: 0 }, { transform: 'none', opacity: 1 }],
  pop: [{ transform: 'translateX(-18%)', opacity: 0 }, { transform: 'none', opacity: 1 }],
  fade: [{ opacity: 0 }, { opacity: 1 }],
}

/**
 * On a phone, moving between the portal's screens works as in an app: the page is not reloaded, the bar at the bottom stays where it is, a deeper screen slides in
 * from the right, the back arrow slides out again and returns to the list as it was left (its filter and its place). On a wide screen links stay plain links.
 */
export function AppNav() {
  const path = usePathname() || '/admin'
  const router = useRouter()
  const move = useRef<Move | null>(null)
  const returned = useRef(false)
  const trail = useRef<string[]>([])

  useLayoutEffect(() => {
    const t = trail.current
    if (t[t.length - 2] === path) t.pop()
    else if (t[t.length - 1] !== path) t.push(path)
    const how = move.current
    move.current = null
    if (returned.current) { returned.current = false; router.refresh() }          // the list may have changed while its record was open
    if (!how || matchMedia('(prefers-reduced-motion:reduce)').matches) return
    document.querySelector('.admin-main')?.animate(FRAMES[how], { duration: how === 'fade' ? 160 : 280, easing: 'cubic-bezier(.2,.8,.2,1)' })
  }, [path, router])

  useEffect(() => {
    const onClick = (e: MouseEvent) => {
      if (e.defaultPrevented || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey || !matchMedia(PHONE).matches) return
      const link = (e.target as Element | null)?.closest?.('a[href]') as HTMLAnchorElement | null
      if (!link || (link.target && link.target !== '_self') || link.hasAttribute('download')) return
      const url = new URL(link.href, location.href)
      if (url.origin !== location.origin || !/^\/admin(\/|$)/.test(url.pathname) || NOT_A_PAGE.test(url.pathname) || WHOLE.test(url.pathname) || url.pathname === location.pathname) return
      e.preventDefault()
      const t = trail.current
      if (link.classList.contains('app-back')) {
        move.current = 'pop'
        if (t[t.length - 2] === url.pathname) { returned.current = true; router.back(); return }
      } else move.current = ROOTS.has(url.pathname) && !link.closest('.admin-main') ? 'fade' : 'push'
      router.push(url.pathname + url.search + url.hash)
    }
    document.addEventListener('click', onClick)
    return () => document.removeEventListener('click', onClick)
  }, [router])
  return null
}
