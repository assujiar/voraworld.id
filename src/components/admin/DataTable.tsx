import { Children, cloneElement, Fragment, isValidElement, type ReactElement, type ReactNode } from 'react'

type Props = { children?: ReactNode; colSpan?: number }
type El = ReactElement<Props>

const textOf = (node: ReactNode): string => Children.toArray(node).map((n) => (typeof n === 'string' || typeof n === 'number' ? String(n) : isValidElement(n) ? textOf((n as El).props.children) : '')).join('').trim()
const is = (node: ReactNode, type: string): node is El => isValidElement(node) && node.type === type
const STATUS = ['Status', 'State', 'Pipeline', 'Consent', 'Published']

/**
 * A table on a wide screen, a list of cards on a phone (admin-mobile.css). Every cell is given the name of its column, which the card prints beside the
 * value, so nothing has to be scrolled sideways. The rows must be written as <tr><td> inside this element: a component that returns a row is passed through unlabelled.
 *   title   the column that heads the card, when it is not the first
 *   wide    columns that take the whole width of the card (long text, forms)
 *   plain   the status column holds more than a short label: show it as an ordinary field
 *   layout  "form" stacks every cell as a full-width field (tables whose cells are inputs)
 */
export function DataTable({ children, title, wide = [], plain = false, layout = 'cards' }: { children: ReactNode; title?: string; wide?: string[]; plain?: boolean; layout?: 'cards' | 'form' }) {
  let labels: string[] = []
  const row = (tr: El) => {
    let column = 0
    return cloneElement(tr, undefined, Children.map(tr.props.children, (td) => {
      if (!is(td, 'td')) return td
      const span = td.props.colSpan ?? 1
      const label = span > 1 ? '' : labels[column] ?? ''
      const role = span > 1 ? 'note' : (title ? label === title : column === 0) ? 'title' : !plain && STATUS.includes(label) ? 'status' : wide.includes(label) ? 'wide' : undefined
      column += span
      return cloneElement(td as ReactElement<Record<string, unknown>>, { 'data-label': label || undefined, 'data-cell': role })
    }))
  }
  const rows = (node: ReactNode): ReactNode => Children.map(node, (n) => (is(n, 'tr') ? row(n) : isValidElement(n) && n.type === Fragment ? cloneElement(n as El, undefined, rows((n as El).props.children)) : n))
  return (
    <table className={`data-table data-table--${layout}`}>
      {Children.map(children, (part) => {
        if (is(part, 'thead')) {
          const head = Children.toArray(part.props.children).find((n) => is(n, 'tr')) as El | undefined
          labels = Children.toArray(head?.props.children).map((th) => textOf((th as El).props.children))
          return part
        }
        return is(part, 'tbody') ? cloneElement(part, undefined, rows(part.props.children)) : part
      })}
    </table>
  )
}
