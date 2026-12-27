import { redirect } from 'next/navigation'
import { auth } from '@/lib/auth'
import { FALLBACK_PATH, can } from '@/lib/authz'
import TopNav from '@/components/layout/TopNav'
import ClickableRow from '@/components/sales/ClickableRow'
import { Badge, Card, EmptyRow, StatusBadge, Table, Tabs, Td } from '@/components/ui'
import { formatDate, formatRupees } from '@/lib/format'
import { listRequests, requestTabOf } from '@/lib/sales/request-view'

const NOTE_LENGTH = 80 // the whole note is on the sale's own page

/** New sales on their way to being approved. An administrator sees all of them; anyone else the ones they entered. */
export default async function ApprovalsPage(props: PageProps<'/sales/approvals'>) {
  const [session, { tab: asked }] = await Promise.all([auth(), props.searchParams])
  const user = session?.user
  if (!user || !can(user.role, 'staff')) redirect(FALLBACK_PATH)
  const tab = requestTabOf(asked)
  const { rows, counts } = await listRequests(user, tab)
  const admin = can(user.role, 'admin')
  const done = tab === 'done'
  const sentBack = tab === 'sent-back'
  const empty = { waiting: admin ? 'No sales are waiting for approval' : 'None of your sales are waiting for approval', 'sent-back': 'Nothing was sent back', done: 'No sale has been decided yet' }[tab]
  const count = (n: number) => (n > 0 ? <Badge variant={tab === 'done' ? 'muted' : 'warning'} className="ml-2">{n}</Badge> : undefined)

  return (
    <>
      <TopNav title="Approvals" subtitle={admin ? 'New sales to check before they are made' : 'The new sales you entered'} />
      <div className="admin-content">
        <div className="mb-4"><Tabs
          label="Approvals"
          active={tab}
          items={[
            { id: 'waiting', label: 'Waiting', href: '/sales/approvals', badge: count(counts.waiting) },
            { id: 'sent-back', label: 'Sent back', href: '/sales/approvals?tab=sent-back', badge: count(counts['sent-back']) },
            { id: 'done', label: 'Done', href: '/sales/approvals?tab=done' },
          ]}
        /></div>
        <Card flush>
          <Table flush stack>
            <thead>
              <tr><th>Unit</th><th>Project</th><th>Buyer</th><th>Price</th><th>Entered by</th><th>Entered on</th>{done && <th>Status</th>}{done && <th>Result</th>}{sentBack && <th>To fix</th>}</tr>
            </thead>
            <tbody>
              {rows.length === 0 ? <EmptyRow colSpan={8}>{empty}</EmptyRow> : rows.map((r) => (
                <ClickableRow key={r.id} href={`/sales/approvals/${r.id}`}>
                  <Td label="Unit"><span><span className="font-semibold">{r.unit}</span> <span className="text-muted text-xs">({r.configuration})</span></span></Td>
                  <Td label="Project">{r.project}</Td>
                  <Td label="Buyer">{r.buyer ?? '—'}</Td>
                  <Td label="Price" className="font-semibold nowrap">{formatRupees(r.agreementValue)}</Td>
                  <Td label="Entered by">{r.enteredBy}</Td>
                  <Td label="Entered on" className="text-muted nowrap">{formatDate(r.enteredOn)}</Td>
                  {done && <Td label="Status"><StatusBadge kind="saleRequest" status={r.status} /></Td>}
                  {done && <Td label="Result">{r.saleNumber ? <Badge>{r.saleNumber}</Badge> : r.note ?? '—'}</Td>}
                  {sentBack && <Td label="To fix">{r.note && r.note.length > NOTE_LENGTH ? `${r.note.slice(0, NOTE_LENGTH).trimEnd()}…` : r.note ?? '—'}</Td>}
                </ClickableRow>
              ))}
            </tbody>
          </Table>
        </Card>
      </div>
    </>
  )
}
