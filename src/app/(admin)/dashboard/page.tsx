import { redirect } from 'next/navigation'
import Headline from '@/components/dashboard/Headline'
import MoneyChart from '@/components/dashboard/MoneyChart'
import Panels from '@/components/dashboard/Panels'
import { BuildingCard, ProjectsTable } from '@/components/dashboard/Projects'
import TopNav from '@/components/layout/TopNav'
import ProjectFilter from '@/components/projects/ProjectFilter'
import { ButtonLink, Card, CardHeader, EmptyState, PageHeader, SplitBar, type SplitPart } from '@/components/ui'
import { auth } from '@/lib/auth'
import { inProject } from '@/lib/dashboard/links'
import { loadDashboard, type DashboardMoney } from '@/lib/dashboard/load'
import { dateInMonth, monthOf } from '@/lib/dashboard/summary'
import { formatCurrency, formatDateLong, formatMonthName, formatMonthYearLong, formatRupeesCompact } from '@/lib/format'
import { dateOfDay, dayOf } from '@/lib/interest'
import { AGING_LABEL, type AgingBucket } from '@/lib/receivables'

const LATE_TONE: Record<AgingBucket, SplitPart['tone']> = { current: 'success', '1-7': 'late-1', '8-15': 'late-2', '16-30': 'late-3', '30plus': 'late-4' }

/** The whole business at a glance, for all projects or the one in the address (?project=…). What a role may not see is not loaded (lib/dashboard/load.ts). */
export default async function DashboardPage(props: PageProps<'/dashboard'>) {
  const session = await auth()
  if (!session) redirect('/login')
  const { project } = await props.searchParams // a promise in this version of Next.js
  const now = new Date()
  const thisMonth = dateInMonth(monthOf(now)) // the month in India, whatever clock the server keeps
  const data = await loadDashboard(session.user.role, typeof project === 'string' ? project : undefined, now, session.user.id)
  const { money, projects, projectId, lines } = data
  const several = projects.length > 1
  const chosen = projectId || !several ? lines[0] : undefined

  return (
    <>
      <TopNav title="Dashboard" subtitle={chosen?.name ?? (several ? 'All projects' : undefined)} />
      <div className="admin-content">
        {projects.length === 0 ? (
          <Card>
            <EmptyState title="No projects yet">
              <p className="mb-4">Sales, payments and building progress show here once there is a project</p>
              <ButtonLink href="/projects" variant="primary">Open All Projects</ButtonLink>
            </EmptyState>
          </Card>
        ) : (
          <>
            {several && <PageHeader subtitle={`As of ${formatDateLong(dateOfDay(dayOf(now)))}`} actions={<ProjectFilter projects={projects} />} />}
            <Headline data={data} thisMonth={thisMonth} />
            {money && <MoneyCards money={money} projectId={projectId} />}
            {chosen ? <BuildingCard line={chosen} money={money} /> : <ProjectsTable lines={lines} money={money} />}
            <Panels data={data} thisMonth={thisMonth} lastMonth={dateInMonth(monthOf(now) - 1)} />
          </>
        )}
      </div>
    </>
  )
}

function MoneyCards({ money, projectId }: { money: DashboardMoney; projectId: string | null }) {
  const months = money.months.map((m) => {
    const date = dateInMonth(m.month)
    return { short: formatMonthName(date, 'short'), name: formatMonthYearLong(date), fellDue: m.fellDue, received: m.received }
  })
  const anyMonth = months.some((m) => m.fellDue > 0 || m.received > 0)
  return (
    <div className="grid grid-2 gap-6 mb-6">
      <Card>
        <CardHeader title="How late is the money" />
        {money.toCollect > 0 ? (
          <SplitBar
            parts={money.aging.map((a) => ({
              label: AGING_LABEL[a.bucket],
              value: formatRupeesCompact(a.amount),
              exact: formatCurrency(a.amount),
              percent: a.percent,
              tone: LATE_TONE[a.bucket],
              href: inProject(`/receivables?bucket=${a.bucket}`, projectId),
            }))}
          />
        ) : <EmptyState>Nothing to collect right now</EmptyState>}
      </Card>
      <Card>
        <CardHeader title="Fell due and received, last 6 months" />
        {anyMonth ? <MoneyChart months={months} /> : <EmptyState>Nothing fell due or came in during the last 6 months</EmptyState>}
      </Card>
    </div>
  )
}
