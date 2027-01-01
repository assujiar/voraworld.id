import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { parentOf } from '@/components/admin/AppBack'
import { DataTable } from '@/components/admin/DataTable'
import { ADMIN_MENU, ADMIN_TABS } from '@/content/admin-menu'

const table = (props: Partial<Parameters<typeof DataTable>[0]> = {}) => renderToStaticMarkup(
  <DataTable {...props}><thead><tr><th>Number</th><th>Customer</th><th>Status</th><th /></tr></thead><tbody>
    {[1, 2].map((n) => <tr key={n}><td><a href={`/x/${n}`}>INV-{n}</a></td><td>PT {n}</td><td>paid</td><td><button>Go</button></td></tr>)}
    <tr><td colSpan={4}>Nothing else.</td></tr>
  </tbody></DataTable>)

describe('admin tables as cards on a phone', () => {
  it('names every cell after its column', () => {
    const html = table({ wide: ['Customer'] })
    expect(html).toContain('<td data-label="Number" data-cell="title"><a href="/x/2">INV-2</a></td><td data-label="Customer" data-cell="wide">PT 2</td><td data-label="Status" data-cell="status">paid</td><td><button>')
    expect(html).toContain('<td colSpan="4" data-cell="note">Nothing else.</td>'.replace('colSpan', html.includes('colspan') ? 'colspan' : 'colSpan'))
  })
  it('can take another column as the head of the card, and show the status as an ordinary field', () => {
    const html = table({ title: 'Customer', plain: true })
    expect(html).toContain('<td data-label="Number"><a')
    expect(html).toContain('<td data-label="Customer" data-cell="title">PT 1</td><td data-label="Status">paid</td>')
  })
})

describe('admin navigation on a phone', () => {
  it('goes back to a list from a record, and has no arrow on a screen of the menu', () => {
    expect(parentOf('/admin/invoices/5')).toBe('/admin/invoices')
    for (const href of [...ADMIN_MENU.flatMap((g) => g.links.map((l) => l.href)), '/admin']) expect(parentOf(href), href).toBeFalsy()
  })
  it('has tabs that are screens of the menu', () => {
    const links = ADMIN_MENU.flatMap((g) => g.links.map((l) => l.href))
    for (const t of ADMIN_TABS) expect([...links, '/admin']).toContain(t.href)
  })
})
