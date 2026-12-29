import Link from 'next/link'
import type { CSSProperties, ReactNode } from 'react'
import { cn } from './cn'

export interface SplitPart {
  label: string
  /** The amount, already formatted */
  value: ReactNode
  /** The exact amount, shown on hover when `value` is a short one */
  exact?: string
  /** Share of the whole, 0-100 */
  percent: number
  /** What the amount is made of, in small print under it */
  note?: ReactNode
  /** Where the part's own list is: the whole line opens it */
  href?: string
  /** `late-1` to `late-4`: how late money is, a little to very, from light to dark */
  tone: 'success' | 'warning' | 'danger' | 'muted' | 'late-1' | 'late-2' | 'late-3' | 'late-4'
}

/**
 * One whole split into its parts (the price of a home: paid, due now, later): a bar, and under it every part with its
 * colour, name, amount and share. The list is what is read out, and the bar never stands alone, so nothing depends on
 * telling the colours apart. A part with nothing in it keeps its line but takes no room in the bar.
 */
export function SplitBar({ parts }: { parts: SplitPart[] }) {
  return (
    <div>
      <div className="split-bar" aria-hidden="true">
        {parts.filter((p) => p.percent > 0).map((p) => (
          <span key={p.label} className={cn('split-bar-part', `split-${p.tone}`)} style={{ '--split-share': p.percent } as CSSProperties} />
        ))}
      </div>
      <dl className="split-list">
        {parts.map((p) => (
          <div key={p.label} className={cn('split-row', p.href && 'split-row-link')}>
            <dt className="split-label">
              <span className={cn('split-swatch', `split-${p.tone}`)} aria-hidden="true" />
              {p.href ? <Link href={p.href}>{p.label}</Link> : p.label}
            </dt>
            <dd className="split-value" title={p.exact}>{p.value}</dd>
            <dd className="split-percent">{p.percent}%</dd>
            {p.note && <dd className="split-note">{p.note}</dd>}
          </div>
        ))}
      </dl>
    </div>
  )
}
