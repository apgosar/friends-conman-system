import { describe, expect, it, vi } from 'vitest'
import { readFileSync, readdirSync } from 'node:fs'
import { renderToStaticMarkup } from 'react-dom/server'
import Companies from '@/components/companies/Companies'
import MilestoneRow from '@/components/projects/MilestoneRow'
import TemplateCoverage from '@/components/projects/TemplateCoverage'
import UnitDetailPanel from '@/components/projects/UnitDetailPanel'
import CommunicationLogTable from '@/components/sales/CommunicationLogTable'
import PaymentScheduleRow from '@/components/sales/PaymentScheduleRow'
import { CommsOffNotice } from '@/components/sales/SaleCommsSwitch'
import { FeedbackProvider } from '@/components/ui'
import { canOpenFile, type Permission } from '@/lib/authz'
import { ROLES, ROLE_LABELS } from '@/lib/roles'

vi.mock('next/navigation', () => ({ useRouter: () => ({ push: vi.fn(), refresh: vi.fn() }) }))

const login = vi.hoisted(() => ({ role: 'VIEWER' }))
vi.mock('next-auth/react', () => ({ useSession: () => ({ data: { user: { role: login.role } } }) }))

// A message tells the person reading it what they can do themselves, or else whom to ask

const textOf = (node: React.ReactNode) => renderToStaticMarkup(<FeedbackProvider>{node}</FeedbackProvider>).replace(/<[^>]+>/g, '')

describe('messages fit the login that reads them', () => {
  it('only an administrator is told to turn communication on', () => {
    expect(textOf(<CommsOffNotice canEdit />)).toContain('Check the details, then turn it on')
    const others = textOf(<CommsOffNotice canEdit={false} />)
    expect(others).toContain('Ask an administrator to check the details and turn it on')
    expect(others).not.toContain('then turn it on')
  })

  it('only an administrator is offered to add a missing template', () => {
    const banner = (canAdd: boolean) => textOf(<TemplateCoverage projectId="p" projectType="FRESH" templates={[]} variant="banner" canAdd={canAdd} />)
    expect(banner(true)).toContain('Add templates')
    expect(banner(true)).not.toContain('Ask an administrator')
    expect(banner(false)).toContain('Ask an administrator to upload them')
    expect(banner(false)).not.toContain('Add templates')
  })

  it.each(['NOT_FOR_SALE', 'SOLD'])('only an App Developer is sent to Building Setup for a unit that is %s', (status) => {
    const unit = { id: 'u', unitNumber: 'A-101', configuration: '2BHK', carpetAreaSqft: 700, status, inquiryCount: 0 } as unknown as React.ComponentProps<typeof UnitDetailPanel>['unit']
    const noop = () => {}
    const panel = (canSetUp: boolean) => textOf(
      <UnitDetailPanel unit={unit} wingName="A" singleWing={false} height={null} inquiries={[]} repeatCount={() => 1} canDelete={false} canQuote={false} canSell={false} canSetUp={canSetUp}
        onClose={noop} onEnlargePlan={noop} onCreateQuote={noop} onShowAllInquiries={noop} onInquiryAction={noop} onReopen={noop} onDelete={noop} />,
    )
    expect(panel(true)).toContain('in Building Setup')
    expect(panel(false)).toContain('ask an App Developer')
    expect(panel(false)).not.toContain('Building Setup')
  })

  it('only an App Developer is told to add the first company', () => {
    expect(textOf(<Companies companies={[]} canAdd />)).toContain('Add the developer company first')
    expect(textOf(<Companies companies={[]} />)).toContain('Ask an App Developer to add the developer company first')
  })
})

describe('a button or link shows only where it works', () => {
  const as = (role: string, node: React.ReactNode) => { login.role = role; return textOf(node) }
  const inTable = (row: React.ReactNode) => <table><tbody>{row}</tbody></table>
  const demand = { id: 's', description: 'On Plinth', status: 'DUE', principalAmount: 100, gstAmount: 5, payments: [{ id: 'p', amount: 50, gstPaid: 0, mode: 'NEFT', receiptNumber: 'R-1', paymentDate: '2026-01-01' }] }

  it('Record Payment is for who may record one', () => {
    const row = (canRecord: boolean) => textOf(inTable(<PaymentScheduleRow schedule={demand} saleId="x" canRecord={canRecord} />))
    expect(row(true)).toContain('Record Payment')
    expect(row(false)).not.toContain('Record Payment')
  })

  it('New Inquiry is not for a Viewer', () => {
    const unit = { id: 'u', unitNumber: 'A-101', configuration: '2BHK', carpetAreaSqft: 700, status: 'AVAILABLE', inquiryCount: 0 } as unknown as React.ComponentProps<typeof UnitDetailPanel>['unit']
    const noop = () => {}
    const panel = (canQuote: boolean) => textOf(
      <UnitDetailPanel unit={unit} wingName="A" singleWing={false} height={null} inquiries={[]} repeatCount={() => 1} canDelete={false} canQuote={canQuote} canSell={false} canSetUp={false}
        onClose={noop} onEnlargePlan={noop} onCreateQuote={noop} onShowAllInquiries={noop} onInquiryAction={noop} onReopen={noop} onDelete={noop} />,
    )
    expect(panel(true)).toContain('New Inquiry')
    expect(panel(false)).not.toContain('New Inquiry')
  })

  it('a milestone is marked complete by an administrator, and its certificate is not for a Viewer', () => {
    const row = (status: string) => inTable(<MilestoneRow m={{ id: 'm', sequence: 1, name: 'Plinth', status, architectCertificateUrl: '/api/files/c.pdf' }} />)
    expect(as('ADMIN', row('PENDING'))).toContain('Mark Complete')
    expect(as('SALES', row('PENDING'))).not.toContain('Mark Complete')
    expect(as('ADMIN', row('COMPLETED'))).not.toContain('complete')
    expect(as('SUPER_ADMIN', row('COMPLETED'))).toContain('Uncomplete')
    expect(as('SALES', row('COMPLETED'))).toContain('View certificate')
    expect(as('VIEWER', row('COMPLETED'))).not.toContain('View certificate')
  })

  it('a message names its attachments to everyone, and links only the ones that open', () => {
    const logs = [{ id: 'l', type: 'RECEIPT', channel: 'EMAIL', status: 'SENT', saleId: 's', createdAt: '2026-01-01', messageContent: 'Hello', attachments: [{ label: 'Receipt', path: '/api/documents/preview/receipt?paymentId=p' }] }]
    const html = (role: string) => { login.role = role; return renderToStaticMarkup(<CommunicationLogTable logs={logs} />) }
    expect(html('ADMIN')).toContain('href="/api/documents/preview/receipt')
    expect(html('SALES')).not.toContain('href=')
    expect(html('SALES')).toContain('Receipt')
  })

  it('a link to a file asks for what its API route asks for', () => {
    const asked = (route: string) => /(?:requireRole|route(?:<.*?>)?)\('(\w+)'/.exec(readFileSync(`src/app/api/${route}/route.ts`, 'utf8'))![1] as Permission
    const who = { any: ['SUPER_ADMIN', 'ADMIN', 'SALES', 'VIEWER'], staff: ['SUPER_ADMIN', 'ADMIN', 'SALES'], admin: ['SUPER_ADMIN', 'ADMIN'] } as Record<string, string[]>
    for (const [route, link] of [
      ['documents/preview/receipt', '/api/documents/preview/receipt?paymentId=p'],
      ['documents/preview/demand-letter', '/api/documents/preview/demand-letter?saleId=s'],
      ['documents/preview/ledger', '/api/documents/preview/ledger?saleId=s'],
      ['documents/[id]/file/[name]', '/api/documents/d/file/Agreement.docx'],
      ['files/[...path]', '/api/files/c.pdf'],
    ]) expect(ROLES.filter((role) => canOpenFile(role, link)), link).toEqual(who[asked(route)])
  })
})

describe('the name of the highest role', () => {
  it('is App Developer, and "Super Admin" is on no screen and in no message', () => {
    expect(ROLE_LABELS.SUPER_ADMIN).toBe('App Developer')
    const files = (readdirSync('src', { recursive: true }) as string[]).filter((f) => /\.tsx?$/.test(f))
    const shown = files.filter((f) => /super[ -]admin/i.test(readFileSync(`src/${f}`, 'utf8').replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|\s)\/\/.*$/gm, '')))
    expect(shown).toEqual([])
  })
})
