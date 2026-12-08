import type { HTMLAttributes, ReactNode, TdHTMLAttributes } from 'react'
import { cn } from './cn'

/**
 * A table that scrolls sideways inside its own box instead of stretching the page.
 * `stack` turns it into one card per row on a phone: give each <Td> a `label` (the column name) and it is shown beside the value.
 * `stack="narrow"` also does so whenever the table's own box is narrow (a half-width card on a tablet or a small laptop).
 * `stack="tablet"` also does so up to 1100 px wide (cards two or three across), for a table with many columns of long
 * figures that would otherwise scroll on a tablet (the Customer Portal's).
 * `flush` removes the border, for a table that sits inside a Card.
 */
export function Table({ children, stack, flush, className, ...rest }: { children: ReactNode; stack?: boolean | 'narrow' | 'tablet'; flush?: boolean } & HTMLAttributes<HTMLTableElement>) {
  return (
    <div className={cn('table-wrapper', flush && 'table-wrapper-flush', stack === 'narrow' && 'table-wrapper-fit')} data-scroll>
      <table className={cn(stack && 'table-stack', stack === 'narrow' && 'table-stack-narrow', stack === 'tablet' && 'table-stack-tablet', className)} {...rest}>{children}</table>
    </div>
  )
}

/**
 * A body cell. Pass `label` (the column name) when the table is `stack`ed; use label="" for a cell with no name, such as
 * the action buttons. `lead` makes the cell the card's heading on a phone (full width, no column name): the milestone of
 * a demand, the number of a receipt. In a stacked card a cell's lines stay one under the other beside its name.
 */
export function Td({ label, lead, className, ...rest }: TdHTMLAttributes<HTMLTableCellElement> & { label?: string; lead?: boolean }) {
  return <td data-label={lead ? undefined : label} className={cn(lead && 'td-lead', className)} {...rest} />
}
