import type { ReactNode } from 'react'
import { inProject } from '@/lib/dashboard/links'
import type { DashboardData, SaleLabel } from '@/lib/dashboard/load'
import { quoteInWords } from '@/lib/dashboard/summary'
import { formatCurrency, formatDate, formatMonthName, formatRupeesCompact } from '@/lib/format'
import ListPanel from './ListPanel'

const Strong = ({ children }: { children: ReactNode }) => <strong className="text-primary">{children}</strong>
const count = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`

/** The lists under the headline figures. Which of them there are depends on what the person may see (lib/dashboard/load.ts). */
export default function Panels({ data, thisMonth, lastMonth }: { data: DashboardData; thisMonth: Date; lastMonth: Date }) {
  const { money, bookings, inquiries, projectId } = data
  // The project is named on a row only while the page shows several
  const about = (s: SaleLabel, ...more: string[]) => [...more, ...(projectId || data.projects.length < 2 ? [] : [s.project])].join(' · ')
  const who = (s: SaleLabel) => `${s.unit} · ${s.buyer}`

  return (
    <div className="grid grid-2 grid-panels gap-6">
      {money && !projectId && data.projects.length > 1 && ( // for one project it is in the building card
        <ListPanel
          title="Money the next stage brings"
          rows={money.nextStages.slice(0, 5).map((n) => ({
            key: n.projectId,
            href: `/projects/${n.projectId}`,
            title: n.project,
            sub: (
              <>
                {n.stage && <div>Next stage: {n.stage}{n.amount === 0 && ', no payment is tied to it'}</div>}
                {n.dated > 0 && <div>{n.amount > 0 && `Also ${formatCurrency(n.dated)}: `}{n.amount > 0 ? 'instalments' : 'Instalments'} that go out by date in the next 30 days</div>}
              </>
            ),
            value: n.amount + n.dated > 0 ? formatCurrency(n.amount || n.dated) : undefined,
            valueNote: n.buyers > 0 ? `from ${count(n.buyers, 'buyer', 'buyers')}` : undefined,
          }))}
          empty="No building has a stage ahead of it"
        />
      )}

      <ListPanel
        title="New bookings"
        lead={
          <>
            {formatMonthName(thisMonth)}: <Strong>{bookings.thisMonth.count}</Strong>{!!bookings.thisMonth.value && ` worth ${formatRupeesCompact(bookings.thisMonth.value)}`}
            {' · '}
            {formatMonthName(lastMonth)}: <Strong>{bookings.lastMonth.count}</Strong>{!!bookings.lastMonth.value && ` worth ${formatRupeesCompact(bookings.lastMonth.value)}`}
          </>
        }
        rows={bookings.latest.map((b) => ({
          key: b.saleId,
          href: `/sales/${b.saleId}`,
          title: who(b),
          sub: about(b, `Booked on ${formatDate(b.bookedOn)}`),
          value: b.value === null ? undefined : formatCurrency(b.value),
        }))}
        empty="No bookings yet"
        seeAll={inProject('/sales', projectId)}
      />

      {money && (
        <ListPanel
          title="Late: who to call first"
          lead={money.lateSales.total > 0 && <><Strong>{formatRupeesCompact(money.late)}</Strong> is late, from {count(money.lateSales.total, 'buyer', 'buyers')}</>}
          rows={money.lateSales.rows.map((s) => ({
            key: s.saleId,
            href: `/sales/${s.saleId}`,
            title: who(s),
            sub: about(s, count(s.demands, 'late payment', 'late payments')),
            value: formatCurrency(s.amount),
            valueNote: `${count(s.days, 'day', 'days')} late`,
            late: true,
          }))}
          empty="Nobody is late"
          seeAll={inProject('/receivables', projectId)}
        />
      )}

      {money && (
        <ListPanel
          title="Coming up in 30 days"
          lead={money.comingUp.total > 0 && <><Strong>{formatRupeesCompact(money.comingUp.amount)}</Strong> in {count(money.comingUp.total, 'payment', 'payments')}</>}
          rows={money.comingUp.rows.map((c) => ({
            key: c.id,
            href: `/sales/${c.saleId}`,
            title: who(c),
            sub: about(c, c.description),
            value: formatCurrency(c.amount),
            valueNote: `${c.raised ? 'Due' : 'Goes out'} ${formatDate(c.on)}`,
          }))}
          empty="Nothing falls due in the next 30 days"
          seeAll={inProject('/receivables?bucket=current', projectId)}
        />
      )}

      {inquiries && (
        <ListPanel
          id="inquiries"
          title="Inquiries to follow up"
          lead={inquiries.open > 0 && <><Strong>{inquiries.toFollowUp}</Strong> to follow up, of {count(inquiries.open, 'open inquiry', 'open inquiries')}</>}
          rows={inquiries.rows.map((q) => ({
            key: q.id,
            href: `/projects/${q.projectId}?unit=${q.unitId}`,
            title: `${q.unit} · ${q.customer}`,
            sub: projectId || data.projects.length < 2 ? undefined : q.project,
            valueNote: quoteInWords(q.daysLeft),
            late: q.daysLeft < 0,
          }))}
          empty={inquiries.open > 0 ? 'No quote is about to run out' : 'No open inquiries'}
        />
      )}

      {money && (
        <ListPanel
          title="Recent payments"
          rows={money.recentPayments.map((p) => ({
            key: p.key,
            href: `/sales/${p.saleId}/payments`,
            title: who(p),
            sub: about(p, p.kind, `Receipt ${p.receiptNumber}`),
            value: formatCurrency(p.amount),
            valueNote: formatDate(p.paidOn),
          }))}
          empty="No payments recorded yet"
          seeAll={inProject('/payments', projectId)}
        />
      )}
    </div>
  )
}
