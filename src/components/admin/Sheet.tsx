'use client'
import { useSearchParams } from 'next/navigation'
import { useEffect, useId, useRef, useState, type KeyboardEvent, type MouseEvent, type ReactNode, type TouchEvent } from 'react'
import { Icon } from './Icon'

/** The width below which the portal looks like an app: the same as in admin-mobile.css and its link in the layout. */
export const PHONE = '(max-width:780px)'

/** What a modal sheet owes the person: focus moves in and back out, Tab stays inside, Escape closes, and the page behind does not scroll. */
export function useModal(open: boolean, close: () => void) {
  const panel = useRef<HTMLDivElement>(null)
  useEffect(() => {
    if (!open) return
    const before = document.activeElement as HTMLElement | null
    document.documentElement.dataset.sheet = 'open'
    panel.current?.focus({ preventScroll: true })
    return () => { delete document.documentElement.dataset.sheet; before?.focus?.({ preventScroll: true }) }
  }, [open])
  const onKeyDown = (e: KeyboardEvent) => {
    if (!open || (e.target as HTMLElement).closest('dialog[open]')) return
    if (e.key === 'Escape') { e.stopPropagation(); close(); return }
    if (e.key !== 'Tab' || !panel.current) return
    const stops = [...panel.current.querySelectorAll<HTMLElement>('a[href],button,input:not([type=hidden]),select,textarea,summary')].filter((x) => !(x as HTMLButtonElement).disabled && x.getClientRects().length)
    const first = stops[0], last = stops[stops.length - 1], at = document.activeElement
    if (!first) return
    if (e.shiftKey && (at === first || at === panel.current)) { e.preventDefault(); last.focus() }
    else if (!e.shiftKey && at === last) { e.preventDefault(); first.focus() }
  }
  return { panel, onKeyDown }
}

/** Pulling the handle down closes the sheet, as people expect from an app. */
export function useDragClose(panel: React.RefObject<HTMLDivElement | null>, close: () => void) {
  const from = useRef<number | null>(null)
  const move = (y: number) => { if (panel.current) { panel.current.style.transition = 'none'; panel.current.style.transform = `translateY(${Math.max(0, y)}px)` } }
  const end = (y: number) => {
    from.current = null
    if (panel.current) { panel.current.style.transition = ''; panel.current.style.transform = '' }
    if (y > 90) close()
  }
  return {
    onTouchStart: (e: TouchEvent) => { from.current = e.touches[0].clientY },
    onTouchMove: (e: TouchEvent) => { if (from.current !== null) move(e.touches[0].clientY - from.current) },
    onTouchEnd: (e: TouchEvent) => { if (from.current !== null) end(e.changedTouches[0].clientY - from.current) },
    onTouchCancel: () => end(0),
  }
}

/**
 * On a phone: a button that opens its children as a bottom sheet. On a wide screen the wrapper disappears (display: contents, admin.css) and the children
 * sit in the page exactly where they always did, so there is one copy of every field.
 *   kind "filter"  a compact button beside the search box; choosing Apply closes the sheet, `active` shows how many filters are on
 *   kind "form"    a full-width button; the sheet closes when the page answers, and stays when the answer is an error
 */
export function Sheet({ label, title = label, kind = 'form', icon = kind === 'filter' ? 'sliders-horizontal' : 'plus', active = 0, children }: {
  label: string; title?: string; kind?: 'filter' | 'form'; icon?: string; active?: number; children: ReactNode
}) {
  const [open, setOpen] = useState(false)
  const close = () => setOpen(false)
  const { panel, onKeyDown } = useModal(open, close)
  const drag = useDragClose(panel, close)
  const id = useId()
  const search = useSearchParams()
  const answer = search?.toString() ?? ''
  useEffect(() => { if (!search?.get('error')) setOpen(false) }, [answer]) // eslint-disable-line react-hooks/exhaustive-deps
  const onClick = (e: MouseEvent) => {
    const button = (e.target as HTMLElement).closest('button')
    if (kind === 'filter' && button?.type === 'submit') setTimeout(close, 0)
  }
  return (
    <div className={`m-sheet m-sheet--${kind}${open ? ' is-open' : ''}`}>
      <button type="button" className="m-sheet__open" aria-haspopup="dialog" aria-expanded={open} aria-controls={id} onClick={() => setOpen(true)}>
        <Icon name={icon} size={20} /><span>{label}</span>{active ? <b className="m-count">{active}</b> : null}
      </button>
      <div className="m-sheet__scrim" onClick={close} />
      <div className="m-sheet__panel" id={id} ref={panel} tabIndex={open ? -1 : undefined} role={open ? 'dialog' : undefined} aria-modal={open || undefined} aria-label={open ? title : undefined} onKeyDown={onKeyDown} onClick={onClick}>
        <div className="m-sheet__head" {...drag}><strong>{title}</strong><button type="button" className="m-close" aria-label="Close" onClick={close}><Icon name="x" /></button></div>
        <div className="m-sheet__body">{children}</div>
      </div>
    </div>
  )
}
