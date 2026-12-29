import type { ReactNode } from 'react'
import Link from 'next/link'
import { Card, CardHeader, EmptyState, cn } from '@/components/ui'

export interface PanelRow { key: string; href?: string; title: ReactNode; sub?: ReactNode; value?: ReactNode; valueNote?: ReactNode; /** The value note is a warning */ late?: boolean }

/** A short list on the dashboard: a few rows, each opening what it is about, and "See all" when there is a full list. */
export default function ListPanel({ id, title, lead, rows, empty, seeAll }: { id?: string; title: string; /** One sentence above the rows, with the total */ lead?: ReactNode; rows: PanelRow[]; empty: string; seeAll?: string }) {
  return (
    <Card id={id} className={cn(id && 'anchor-target')}>
      <CardHeader title={title} actions={seeAll && rows.length > 0 ? <Link href={seeAll} className="link-btn panel-more" aria-label={`See all: ${title}`}>See all</Link> : undefined} />
      {lead && <p className="panel-lead">{lead}</p>}
      {rows.length === 0 ? <EmptyState>{empty}</EmptyState> : (
        <ul className="panel-list">
          {rows.map((r) => {
            const content = (
              <>
                <div className="panel-row-main">
                  <div className="font-medium text-primary">{r.title}</div>
                  {r.sub && <div className="text-sm text-muted">{r.sub}</div>}
                </div>
                {(r.value || r.valueNote) && (
                  <div className="panel-row-value">
                    {r.value && <div className="font-semibold nowrap">{r.value}</div>}
                    {r.valueNote && <div className={cn('text-sm', r.late ? 'text-danger' : 'text-muted')}>{r.valueNote}</div>}
                  </div>
                )}
              </>
            )
            return <li key={r.key}>{r.href ? <Link href={r.href} className="list-row">{content}</Link> : <div className="list-row">{content}</div>}</li>
          })}
        </ul>
      )}
    </Card>
  )
}
