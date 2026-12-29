/**
 * Approval of new sales, for the projects that ask for it (Settings). What a person enters is kept as a request: not a sale, so no
 * list, figure, message or portal knows it. Its unit and parking spaces are on hold meanwhile (lib/sales/holds.ts). An administrator
 * approves it, which makes the sale the usual way (createSaleIn) in the same transaction, corrects it, sends it back or rejects it.
 * An administrator may approve a sale of their own: it still goes through here, so that it is on record.
 */

import { Prisma, type SaleRequest } from '@prisma/client'
import { prisma, transaction, type DbTransaction } from '@/lib/db'
import { can } from '@/lib/authz'
import { fail } from '@/lib/errors'
import { holdParkingSlots, releaseHeldParking } from '@/lib/parking-sale'
import { PARKING_ON_HOLD } from '@/lib/sales/holds'
import { SALE_REQUEST_STATUS } from '@/lib/status'
import { SALE_TRANSACTION, afterSaleCreated, createSaleIn, isDuplicateActiveSale, lockFreeUnit, type SaleCreateInput } from '@/lib/sales/create-sale'
import { applyChange, openForm, sealForm, toStored, type RequestChangeInput, type StoredForm } from '@/lib/sales/request-form'
import { formChanges } from '@/lib/sales/request-changes'

export interface Actor { id: string; role: unknown }

/** An administrator sees every request; anyone else only the ones they entered. */
export const requestsOf = (user: Actor) => (can(user.role, 'admin') ? {} : { createdById: user.id })

const OPEN = ['WAITING', 'SENT_BACK']
const audit = (tx: DbTransaction, request: { id: string; projectId: string }, userId: string, action: string, newValues: Record<string, unknown> = {}) =>
  tx.auditLog.create({ data: { userId, projectId: request.projectId, entityType: 'sale_request', entityId: request.id, action, newValues: newValues as Prisma.InputJsonValue } })

class TriedOut extends Error {}
/**
 * Makes the sale and takes it back at once, so that whatever an approval would refuse is refused now, while the person who typed it
 * is still there, by the very same rules. Nothing of it stays, not even the sale number.
 */
async function tryOut(form: SaleCreateInput, actorId: string, requestId?: string) {
  try {
    await transaction(async (tx) => { await createSaleIn(tx, form, actorId, requestId); throw new TriedOut() }, SALE_TRANSACTION)
  } catch (err) {
    if (!(err instanceof TriedOut)) throw err
  }
}

/** Two people keeping the same unit at the same moment: the database lets one through. */
const refuseTwin = (err: unknown): never => {
  throw isDuplicateActiveSale(err) ? fail('conflict', 'This unit was just taken by someone else. Choose another unit') : err
}

/** Enter a new sale for approval. */
export async function submitRequest(input: SaleCreateInput, actorId: string): Promise<SaleRequest> {
  await tryOut(input, actorId)
  return transaction(async (tx) => {
    await lockFreeUnit(tx, { projectId: input.projectId, unitId: input.unitId })
    const request = await tx.saleRequest.create({
      data: { projectId: input.projectId, unitId: input.unitId, agreementValue: input.agreementValue, form: sealForm(toStored(input)), createdById: actorId },
    })
    if (!(await holdParkingSlots(tx, { projectId: input.projectId, requestId: request.id, slotIds: input.parkingSlotIds ?? [] }))) throw fail('conflict', `${PARKING_ON_HOLD}. Choose another one`)
    await audit(tx, request, actorId, 'submitted', { unitId: input.unitId, agreementValue: input.agreementValue })
    return request
  }, SALE_TRANSACTION).catch(refuseTwin)
}

/** Runs one step on a request, with the request locked, after checking that this person may see it and that it is still at a stage the step is for. */
const step = <T>(id: string, user: Actor, from: string[], work: (tx: DbTransaction, request: SaleRequest) => Promise<T>): Promise<T> =>
  transaction(async (tx) => {
    await tx.$queryRaw`SELECT id FROM sale_requests WHERE id = ${id} FOR UPDATE`
    const request = await tx.saleRequest.findFirst({ where: { id, ...requestsOf(user) } })
    if (!request) throw fail('notFound', 'Sale not found')
    if (!from.includes(request.status)) throw fail('conflict', `This sale has already been ${SALE_REQUEST_STATUS[request.status].label.toLowerCase()}`)
    return work(tx, request)
  }, SALE_TRANSACTION)

const CHANGED_MEANWHILE = 'This sale was changed while you had it open. Check it again'

/** Correct it (an administrator) or fix what it was sent back for (the person who entered it). It waits for approval again. */
export async function changeRequest(id: string, { version, ...change }: RequestChangeInput, user: Actor) {
  const saved = await prisma.saleRequest.findFirst({ where: { id, ...requestsOf(user) } })
  if (!saved) throw fail('notFound', 'Sale not found')
  if (OPEN.includes(saved.status)) await tryOut(applyChange(openForm(saved.form), change), user.id, id)
  return step(id, user, OPEN, async (tx, request) => {
    if (request.version !== version) throw fail('conflict', CHANGED_MEANWHILE)
    const before = openForm(request.form)
    const form = applyChange(before, change)
    await lockFreeUnit(tx, { projectId: request.projectId, unitId: form.unitId, requestId: id })
    if (!(await holdParkingSlots(tx, { projectId: request.projectId, requestId: id, slotIds: form.parkingSlotIds ?? [] }))) throw fail('conflict', `${PARKING_ON_HOLD}. Choose another one`)
    const units = await tx.unit.findMany({ where: { id: { in: [before.unitId, form.unitId] } }, select: { id: true, unitNumber: true } })
    const changes = formChanges(before, form, Object.fromEntries(units.map((u) => [u.id, u.unitNumber])))
    const updated = await tx.saleRequest.update({
      where: { id },
      data: { unitId: form.unitId, agreementValue: form.agreementValue, form: sealForm(form), status: 'WAITING', note: null, version: { increment: 1 } },
    })
    await audit(tx, request, user.id, 'changed', { changes })
    return { request: updated, resubmitted: request.status === 'SENT_BACK' }
  }).catch(refuseTwin)
}

/** Ask the person who entered it to fix something. The unit and parking stay on hold. */
export const sendBackRequest = (id: string, note: string, user: Actor) =>
  step(id, user, ['WAITING'], async (tx, request) => {
    await audit(tx, request, user.id, 'sent_back', { note })
    return tx.saleRequest.update({ where: { id }, data: { status: 'SENT_BACK', note, checkedById: user.id, checkedAt: new Date() } })
  })

/** It ends here without a sale: the unit and parking are free again and the buyers' details are gone. */
const close = (status: 'REJECTED' | 'WITHDRAWN', from: string[]) => (id: string, note: string | null, user: Actor) =>
  step(id, user, from, async (tx, request) => {
    if (status === 'WITHDRAWN' && request.createdById !== user.id) throw fail('forbidden', 'Only the person who entered this sale can withdraw it')
    await releaseHeldParking(tx, id)
    await audit(tx, request, user.id, status.toLowerCase(), note ? { note } : {})
    return tx.saleRequest.update({ where: { id }, data: { status, note, form: null, ...(status === 'REJECTED' && { checkedById: user.id, checkedAt: new Date() }) } })
  })
export const rejectRequest = close('REJECTED', OPEN)
export const withdrawRequest = close('WITHDRAWN', OPEN)

/**
 * Approve it: the sale is made, by the same rules as any other, and the request is marked approved, together or not at all. `version`
 * is the one the administrator was looking at. Due dates count from today, not from the day it was entered.
 */
export async function approveRequest(id: string, version: number, user: Actor) {
  const sale = await step(id, user, ['WAITING'], async (tx, request) => {
    if (request.version !== version) throw fail('conflict', CHANGED_MEANWHILE)
    const made = await createSaleIn(tx, openForm(request.form) as StoredForm, user.id, id)
    await releaseHeldParking(tx, id)
    await tx.saleRequest.update({ where: { id }, data: { status: 'APPROVED', saleId: made.id, note: null, form: null, checkedById: user.id, checkedAt: new Date() } })
    await audit(tx, request, user.id, 'approved', { saleId: made.id, saleNumber: made.saleNumber, enteredBy: request.createdById, ownSale: request.createdById === user.id })
    return made
  }).catch(refuseTwin)
  await afterSaleCreated(sale.id)
  return sale
}
