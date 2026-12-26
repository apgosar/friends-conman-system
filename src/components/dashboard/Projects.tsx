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
const stageReached = (b: Building) => (b.stages > 0 ? progressLabel(b.last ? { name: b.last } : null) : 'No stages set up')

/** One line per project, so they can be compared; a line narrows the dashboard to its project. */
export function ProjectsTable({ lines, money }: { lines: ProjectLine[]; money: DashboardMoney | null }) {
  return (
    <Card flush className="mb-6">
      <div className="p-5 pb-0"><CardHeader title="Project by project" /></div>
      <Table flush stack>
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

/** How far the building of the chosen project is. */
export function BuildingCard({ line }: { line: ProjectLine }) {
  const { building: b } = line
  return (
    <Card className="mb-6">
      <CardHeader title={`Building progress: ${line.name}`} actions={<ButtonLink href={`/projects/${line.id}`} size="sm">Open project</ButtonLink>} />
      <div className="flex justify-between gap-4 mb-2 wrap">
        <span className="font-medium">{stageReached(b)}</span>
        {b.stages > 0 && <span className="text-muted">{b.done} of {b.stages} stages done</span>}
      </div>
      {b.stages > 0 && <Meter percent={share(b.done, b.stages)} />}
      <div className="flex gap-6 mt-3 wrap text-sm text-muted">
        {b.next && <span>Next stage: {b.next}</span>}
        {b.expectedCompletion && <span>Expected completion: {formatMonthYearLong(b.expectedCompletion)}</span>}
      </div>
    </Card>
  )
}
