import Link from 'next/link'
import type { CSSProperties, ReactNode } from 'react'
import { cn } from './cn'
import { Figure } from './Figure'

/**
 * A headline number with a label. `accent` is any CSS colour or gradient for the top edge. The value always fits the card
 * (see Figure). With `href` the whole card opens the list behind the number. Without a `value` the card is a headline in
 * words: its `note` (a short list, a sentence) takes the place of the number.
 */
export function StatCard({ label, value, note, accent, icon, exact, href }: { label: ReactNode; value?: string | number; note?: ReactNode; accent?: string; icon?: ReactNode; /** The exact amount, shown on hover when `value` is a short one */ exact?: string; href?: string }) {
  const style = accent ? ({ '--accent-gradient': accent } as CSSProperties) : undefined
  const content = (
    <>
      <div className="stat-label">{label}</div>
      {value !== undefined && <Figure className="stat-value" title={exact}>{value}</Figure>}
      {note && <div className="stat-sub">{note}</div>}
      {icon && <div className="stat-icon" aria-hidden="true">{icon}</div>}
    </>
  )
  return href
    ? <Link href={href} className={cn('stat-card', 'stat-card-link')} style={style}>{content}</Link>
    : <div className="stat-card" style={style}>{content}</div>
}
