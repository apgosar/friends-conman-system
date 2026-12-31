import { prisma } from '@/lib/db'
import { can } from '@/lib/authz'
import { duplicateContacts } from '@/lib/buyers'
import { belowMinimum, type MinimumPrices } from '@/lib/minimum-price'
import { activeSale } from '@/lib/soft-delete'
import { OPEN_REQUEST } from '@/lib/sales/holds'
import { saleCharges } from '@/lib/sales/sale-charges'
import { openForm, type StoredForm } from '@/lib/sales/request-form'
import { requestsOf, type Actor } from '@/lib/sales/sale-request'
import { pointsToCheck } from '@/lib/sales/request-checks'
import type { FormChange } from '@/lib/sales/request-changes'

/** What the menu shows: `uses`: a project asks for approval; `open`: there is something to see; `count`: what waits for this person. */
export interface ApprovalMenu { uses: boolean; open: boolean; count: number }

export async function approvalMenu(user: Actor): Promise<ApprovalMenu> {
  if (!can(user.role, 'staff')) return { uses: false, open: false, count: 0 }
  const mine = requestsOf(user)
  const [projects, open, count] = await Promise.all([
    prisma.project.count({ where: { saleApproval: true } }),
    prisma.saleRequest.count({ where: { ...OPEN_REQUEST, ...mine } }),
    prisma.saleRequest.count({ where: { status: can(user.role, 'admin') ? 'WAITING' : 'SENT_BACK', ...mine } }),
  ])
  return { uses: projects > 0, open: projects > 0 || open > 0, count }
}

export const REQUEST_TABS = { waiting: ['WAITING'], 'sent-back': ['SENT_BACK'], done: ['APPROVED', 'REJECTED', 'WITHDRAWN'] } as const
export type RequestTab = keyof typeof REQUEST_TABS
export const requestTabOf = (value: unknown): RequestTab => (typeof value === 'string' && Object.hasOwn(REQUEST_TABS, value) ? (value as RequestTab) : 'waiting')

const DONE_SHOWN = 200

const readForm = (sealed: string | null): StoredForm | null => {
  if (!sealed) return null
  try { return openForm(sealed) } catch { return null }
}

async function namesOf(ids: (string | null)[]): Promise<Map<string, string>> {
  const users = await prisma.user.findMany({ where: { id: { in: [...new Set(ids.filter((id): id is string => !!id))] } }, select: { id: true, name: true } })
  return new Map(users.map((u) => [u.id, u.name]))
}

/** The requests this person may see, one tab of them, with how many each tab has. The one that waits longest comes first. */
export async function listRequests(user: Actor, tab: RequestTab) {
  const mine = requestsOf(user)
  const [rows, counts] = await Promise.all([
    prisma.saleRequest.findMany({
      where: { ...mine, status: { in: [...REQUEST_TABS[tab]] } },
      orderBy: tab === 'done' ? { updatedAt: 'desc' } : { createdAt: 'asc' },
      take: tab === 'done' ? DONE_SHOWN : undefined,
      include: {
        project: { select: { name: true } }, unit: { select: { unitNumber: true, configuration: true } },
        sale: { select: { saleNumber: true, buyers: { where: { isPrimary: true }, take: 1, select: { fullName: true } } } },
      },
    }),
    prisma.saleRequest.groupBy({ by: ['status'], where: mine, _count: { _all: true } }),
  ])
  const names = await namesOf(rows.flatMap((r) => [r.createdById, r.checkedById]))
  const countOf = (statuses: readonly string[]) => counts.filter((c) => statuses.includes(c.status)).reduce((sum, c) => sum + c._count._all, 0)
  return {
    counts: { waiting: countOf(REQUEST_TABS.waiting), 'sent-back': countOf(REQUEST_TABS['sent-back']), done: countOf(REQUEST_TABS.done) } satisfies Record<RequestTab, number>,
    rows: rows.map((r) => ({
      id: r.id, status: r.status, project: r.project.name, unit: r.unit.unitNumber, configuration: r.unit.configuration, agreementValue: Number(r.agreementValue),
      buyer: r.sale?.buyers[0]?.fullName ?? readForm(r.form)?.buyers[0]?.fullName ?? null,
      enteredBy: names.get(r.createdById) ?? 'Someone who left', enteredOn: r.createdAt,
      checkedBy: r.checkedById ? names.get(r.checkedById) ?? null : null, saleNumber: r.sale?.saleNumber ?? null, note: r.note,
    })),
  }
}

export interface RequestEvent { id: string; action: string; by: string; at: Date; note?: string; ownSale?: boolean; changes: FormChange[] }

/** Everything that happened to a request, oldest first, from the audit log. */
export async function requestHistory(id: string): Promise<RequestEvent[]> {
  const logs = await prisma.auditLog.findMany({ where: { entityType: 'sale_request', entityId: id }, orderBy: { createdAt: 'asc' }, include: { user: { select: { name: true } } } })
  return logs.map((l) => {
    const values = (l.newValues ?? {}) as { note?: string; ownSale?: boolean; changes?: FormChange[] }
    return { id: l.id, action: l.action, by: l.user?.name ?? 'Someone who left', at: l.createdAt, note: values.note, ownSale: values.ownSale, changes: values.changes ?? [] }
  })
}

/** One request with all that is needed to check it. `sale` is null once it is decided: the form is gone by then. */
export async function loadRequest(id: string, user: Actor) {
  const request = await prisma.saleRequest.findFirst({
    where: { id, ...requestsOf(user) },
    include: {
      project: { include: { parkingFields: { orderBy: { sequence: 'asc' } }, charges: { orderBy: { sequence: 'asc' } } } },
      unit: { include: { floor: { include: { wing: true } } } },
      parkingSlots: { orderBy: { sequence: 'asc' } },
      sale: { select: { id: true, saleNumber: true, deletedAt: true } },
    },
  })
  if (!request) return null
  const [names, history, sale] = await Promise.all([
    namesOf([request.createdById, request.checkedById]),
    requestHistory(id),
    request.form ? describeForm(openForm(request.form), request) : null,
  ])
  return {
    request, history, sale,
    enteredBy: names.get(request.createdById) ?? 'Someone who left',
    checkedBy: request.checkedById ? names.get(request.checkedById) ?? 'Someone who left' : null,
  }
}

async function describeForm(form: StoredForm, { project, unit }: { project: Parameters<typeof saleCharges>[0] & MinimumPrices & { charges: Parameters<typeof saleCharges>[1] }; unit: { category: string; carpetAreaSqft: number; configuration: string } }) {
  const charges = saleCharges(project, project.charges, unit, form)
  const present = (values: (string | null | undefined)[]) => values.filter((v): v is string => !!v?.trim())
  const phones = present(form.buyers.map((b) => b.whatsappNumber)), emails = present(form.buyers.map((b) => b.email))
  const [quotation, others, tenant] = await Promise.all([
    form.inquiryId ? prisma.inquiry.findUnique({ where: { id: form.inquiryId }, select: { customerName: true, agreementValue: true, createdAt: true } }) : null,
    prisma.buyer.findMany({
      where: { sale: activeSale, OR: [{ whatsappNumber: { in: phones } }, { email: { in: emails, mode: 'insensitive' } }] },
      select: { fullName: true, whatsappNumber: true, email: true, sale: { select: { id: true, saleNumber: true, unit: { select: { unitNumber: true } }, project: { select: { name: true } } } } },
      take: 10,
    }),
    form.tenantId ? prisma.tenant.findUnique({ where: { id: form.tenantId }, select: { name: true, oldFlatNumber: true } }) : null,
  ])
  const points = pointsToCheck({
    agreementValue: form.agreementValue, buyers: form.buyers,
    lowPrice: belowMinimum(project, form.agreementValue, unit, form.saleType),
    charges: saleCharges(project, project.charges, unit, { ...form, gstRatePercent: undefined }), // against the project's own rate, whatever rate was chosen
    quotation: quotation && { ...quotation, agreementValue: Number(quotation.agreementValue) },
    others: others.map((o) => ({ saleId: o.sale.id, saleNumber: o.sale.saleNumber, unit: o.sale.unit.unitNumber, project: o.sale.project.name, buyer: o.fullName, whatsappNumber: o.whatsappNumber, email: o.email })),
    duplicates: duplicateContacts(form.buyers.map((b, i) => ({ id: b.id, fullName: b.fullName, isPrimary: i === 0, email: b.email ?? null, whatsappNumber: b.whatsappNumber ?? null, receiveComms: b.receiveComms ?? true }))),
  })
  return { form, charges, points, tenant }
}
