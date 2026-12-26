import type { ReactNode } from 'react'
import ClickableRow from '@/components/sales/ClickableRow'
import { ButtonLink, Card, CardHeader, Table, Td, cn } from '@/components/ui'
import { inProject } from '@/lib/dashboard/links'
import type { DashboardMoney, ProjectLine } from '@/lib/dashboard/load'
import type { Building, UnitCount } from '@/lib/dashboard/summary'
import { formatCurrency, formatMonthYearLong, formatRupeesCompact } from '@/lib/format'
import { progressLabel } from '@/lib/milestones'

const share = (part: number, whole: number) => (whole > 0 ? Math.round((part / whole) * 100) : 0)
const Short = ({ amount }: { amount: number }) => <span title={formatCurrency(amount)}>{formatRupeesCompact(amount)}</span>
const Meter = ({ percent }: { percent: number }) => <div className="progress-bar" aria-hidden="true"><div className="progress-fill" style={{ width: `${percent}%` }} /></div>
const Fact = ({ label, children }: { label: string; children: ReactNode }) => <div><div className="text-sm text-muted">{label}</div><div className="font-semibold">{children}</div></div>
const stageReached = (b: Building) => (b.stages > 0 ? progressLabel(b.last ? { name: b.last } : null) : 'No stages set up')

/** One line per project, so they can be compared; a line narrows the dashboard to its project. */
export function ProjectsTable({ lines, money }: { lines: ProjectLine[]; money: DashboardMoney | null }) {
  return (
    <Card className="mb-6">
      <CardHeader title="Project by project" />
      <Table flush stack="tablet">
        <thead>
          <tr>
            <th>Project</th><th>Units sold</th>
            {money && <><th className="text-right">To collect</th><th className="text-right">Late</th><th className="text-right">Received this month</th></>}
            <th>Building</th>
          </tr>
        </thead>
        <tbody>
          {lines.map((p) => {
            const own = money?.byProject[p.id] ?? { toCollect: 0, late: 0, received: 0 }
            return (
              <ClickableRow key={p.id} href={inProject('/dashboard', p.id)}>
                <Td label="Project" className="font-medium">{p.name}</Td>
                <Td label="Units sold"><SoldMeter units={p.units} /></Td>
                {money && (
                  <>
                    <Td label="To collect" className="text-right font-semibold"><Short amount={own.toCollect} /></Td>
                    <Td label="Late" className={cn('text-right font-semibold', own.late > 0 ? 'text-danger' : 'text-muted')}><Short amount={own.late} /></Td>
                    <Td label="Received this month" className="text-right font-semibold"><Short amount={own.received} /></Td>
                  </>
                )}
                <Td label="Building"><div>{stageReached(p.building)}</div>{p.building.expectedCompletion && <div className="text-sm text-muted">Expected {formatMonthYearLong(p.building.expectedCompletion)}</div>}</Td>
              </ClickableRow>
            )
          })}
        </tbody>
      </Table>
    </Card>
  )
}

function SoldMeter({ units }: { units: UnitCount }) {
  if (units.total === 0) return <span className="text-muted">No units yet</span>
  return (
    <div className="sold-meter">
      <div>{units.sold} of {units.total}</div>
      <Meter percent={share(units.sold, units.total)} />
    </div>
  )
}

/** How far the building of the chosen project is, and (for those who may see money) what its next stage brings. */
export function BuildingCard({ line, money }: { line: ProjectLine; money: DashboardMoney | null }) {
  const { building: b } = line
  const next = money?.nextStages.find((n) => n.projectId === line.id)
  return (
    <Card className="mb-6">
      <CardHeader title={`Building progress: ${line.name}`} actions={<ButtonLink href={`/projects/${line.id}`} size="sm">Open project</ButtonLink>} />
      <div className="flex justify-between gap-4 mb-2 wrap">
        <span className="font-medium">{stageReached(b)}</span>
        {b.stages > 0 && <span className="text-muted">{b.done} of {b.stages} stages done</span>}
      </div>
      {b.stages > 0 && <Meter percent={share(b.done, b.stages)} />}
      <div className="building-facts">
        {b.next && <Fact label="Next stage">{b.next}</Fact>}
        {next && next.amount > 0 && <Fact label={next.stage === b.next ? 'Money it brings' : `Money ${next.stage} brings`}>{formatCurrency(next.amount)} <span className="text-muted font-normal">from {next.buyers} {next.buyers === 1 ? 'buyer' : 'buyers'}</span></Fact>}
        {next && next.dated > 0 && <Fact label="Instalments in the next 30 days">{formatCurrency(next.dated)}</Fact>}
        {b.expectedCompletion && <Fact label="Expected completion">{formatMonthYearLong(b.expectedCompletion)}</Fact>}
      </div>
    </Card>
  )
}
