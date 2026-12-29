import { Building2, CircleCheck, IndianRupee, ListTodo, MessageCircleQuestion, NotebookPen } from 'lucide-react'
import Link from 'next/link'
import { StatCard, cn } from '@/components/ui'
import { inProject } from '@/lib/dashboard/links'
import type { Action, DashboardData, DashboardMoney } from '@/lib/dashboard/load'
import type { UnitCount } from '@/lib/dashboard/summary'
import { formatCurrency, formatMonthName, formatRupeesCompact } from '@/lib/format'

const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`

/** The four answers at the top of the dashboard: two about money (or, for Sales, about buyers), what is sold, and what to do today. */
export default function Headline({ data, thisMonth }: { data: DashboardData; thisMonth: Date }) {
  const { money, bookings, inquiries, projectId } = data
  return (
    <div className="grid grid-headline mb-6">
      {money && <ToCollect money={money} projectId={projectId} />}
      {money && <Received money={money} projectId={projectId} thisMonth={thisMonth} />}
      <UnitsSold units={data.units} href={projectId ? `/projects/${projectId}` : '/projects'} />
      {!money && (
        <StatCard
          label={`New bookings in ${formatMonthName(thisMonth)}`}
          value={bookings.thisMonth.count}
          note={`${bookings.lastMonth.count} last month`}
          icon={<NotebookPen />}
          accent="var(--color-success)"
          href={inProject('/sales', projectId)}
        />
      )}
      {!money && inquiries && (
        <StatCard label="Open inquiries" value={inquiries.open} note={inquiries.toFollowUp > 0 ? `${inquiries.toFollowUp} to follow up` : undefined} icon={<MessageCircleQuestion />} accent="var(--color-info)" />
      )}
      <NeedsAction actions={data.actions} />
    </div>
  )
}

function ToCollect({ money, projectId }: { money: DashboardMoney; projectId: string | null }) {
  return (
    <StatCard
      label="To collect now"
      value={formatRupeesCompact(money.toCollect)}
      exact={formatCurrency(money.toCollect)}
      note={money.toCollect > 0 && (
        <>
          <div className={cn(money.late > 0 && 'font-semibold text-danger')}>{money.late > 0 ? `${formatRupeesCompact(money.late)} is late` : 'Nothing is late'}</div>
          {money.interest > 0 && <div>Includes {formatRupeesCompact(money.interest)} late interest</div>}
        </>
      )}
      icon={<IndianRupee />}
      href={inProject('/receivables', projectId)}
    />
  )
}

function Received({ money, projectId, thisMonth }: { money: DashboardMoney; projectId: string | null; thisMonth: Date }) {
  return (
    <StatCard
      label={`Received in ${formatMonthName(thisMonth)}`}
      value={formatRupeesCompact(money.receivedThisMonth)}
      exact={formatCurrency(money.receivedThisMonth)}
      note={(money.paidPercent !== null || money.refundedThisMonth > 0) && (
        <>
          {money.refundedThisMonth > 0 && <div className="font-semibold">{formatRupeesCompact(money.refundedThisMonth)} refunded</div>}
          {money.paidPercent !== null && <div>{`Of ${formatRupeesCompact(money.fellDueThisMonth)} that fell due this month, ${money.paidPercent === 100 ? 'all' : `${money.paidPercent}%`} is paid`}</div>}
        </>
      )}
      icon={<CircleCheck />}
      accent="var(--color-success)"
      href={inProject('/payments', projectId)}
    />
  )
}

function UnitsSold({ units, href }: { units: UnitCount; href: string }) {
  const notes = [units.byHand > 0 && `${units.byHand} marked sold by hand`, units.forTenants > 0 && plural(units.forTenants, 'is for a tenant', 'are for tenants')].filter(Boolean)
  return (
    <StatCard
      label="Units sold"
      value={`${units.sold} of ${units.total}`}
      note={units.total > 0 && (
        <>
          <div className="font-semibold">{units.left > 0 ? `${units.left} left to sell` : 'All sold'}</div>
          {notes.length > 0 && <div>Of the sold, {notes.join(' and ')}</div>}
        </>
      )}
      icon={<Building2 />}
      accent="var(--color-accent)"
      href={href}
    />
  )
}

function NeedsAction({ actions }: { actions: Action[] }) {
  return (
    <StatCard
      label="Needs action"
      icon={<ListTodo />}
      accent={actions.length > 0 ? 'var(--color-warning)' : 'var(--color-success)'}
      note={actions.length === 0 ? 'Nothing is waiting for you' : (
        <ul className="action-list">
          {actions.map((a) => (
            <li key={a.many}><Link href={a.href}><strong className={cn(a.urgent && 'text-danger')}>{a.count}</strong> {a.count === 1 ? a.one : a.many}</Link></li>
          ))}
        </ul>
      )}
    />
  )
}
