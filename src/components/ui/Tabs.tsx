'use client'

import Link from 'next/link'
import { type ReactNode, useEffect, useRef } from 'react'
import { cn } from './cn'

export interface TabItem<T extends string = string> {
  id: T
  label: ReactNode
  href?: string
  badge?: ReactNode
  /** Shown before the label; in the phone bar (`bar`) it sits above the short label. */
  icon?: ReactNode
  /** The one-word name used in the phone bar (`bar`): "Payments" for "Demands & Receipts". */
  shortLabel?: string
}

/**
 * Tabs. Give each item an `href` for navigation tabs (ProjectTabs), or pass `onChange` for in-page tabs.
 * Scrolls sideways when they do not fit. With `bar`, a phone shows them instead as an app-style bar fixed to the
 * bottom of the screen (icon over `shortLabel`), so every section stays in view and in reach of the thumb; the page
 * leaves room for it by itself. One `bar` per page.
 */
export function Tabs<T extends string>({ items, active, onChange, label = 'Sections', bar = false }: { items: TabItem<T>[]; active: T; onChange?: (id: T) => void; label?: string; bar?: boolean }) {
  const strip = useRef<HTMLDivElement>(null)
  // When the tabs scroll sideways, bring the selected one into the middle of the strip (only the strip moves, not the page)
  useEffect(() => {
    const box = strip.current
    const tab = box?.querySelector<HTMLElement>('.tab.active')
    if (!box || !tab || box.scrollWidth <= box.clientWidth) return
    const b = box.getBoundingClientRect()
    const t = tab.getBoundingClientRect()
    box.scrollLeft += t.left - b.left - (b.width - t.width) / 2
  }, [active])
  return (
    <div ref={strip} className={cn('tabs', bar && 'tabs-bar')} role={onChange ? 'tablist' : undefined} aria-label={label} data-bottom-bar={bar || undefined}>
      {items.map((item) => {
        const className = cn('tab', item.id === active && 'active')
        const icon = item.icon && <>{item.icon} </>
        const content = bar
          ? <>{icon}<span className="tab-text">{item.label}</span><span className="tab-text-short">{item.shortLabel ?? item.label}</span>{item.badge}</>
          : <>{icon}{item.label}{item.badge}</>
        return item.href ? (
          <Link key={item.id} href={item.href} className={className} aria-current={item.id === active ? 'page' : undefined}>{content}</Link>
        ) : (
          <button key={item.id} type="button" role="tab" aria-selected={item.id === active} className={className} onClick={() => onChange?.(item.id)}>{content}</button>
        )
      })}
    </div>
  )
}
