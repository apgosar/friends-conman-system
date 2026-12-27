import type { DbTransaction } from '@/lib/db'

/**
 * A new sale that waits for approval keeps its unit and its parking spaces, so nobody else can sell them meanwhile. They are not
 * sold: the unit's own status does not change, and everything that hands out a unit or a space checks here instead.
 */
export const OPEN_REQUEST = { status: { in: ['WAITING', 'SENT_BACK'] } }

export const UNIT_ON_HOLD = 'This unit is on hold for a new sale that is waiting for approval'
export const PARKING_ON_HOLD = 'This space is on hold for a new sale that is waiting for approval'

/** `except`: the request that is being changed or approved, whose own hold does not count. */
export const isUnitOnHold = async (db: Pick<DbTransaction, 'saleRequest'>, unitId: string, except?: string): Promise<boolean> =>
  (await db.saleRequest.count({ where: { ...OPEN_REQUEST, unitId, id: except ? { not: except } : undefined } })) > 0

/** Spaces that can be sold: no sale, nothing allotted outside the app, and not on hold (except for `requestId`, the request itself). */
export const freeSlots = (requestId?: string) => ({
  saleId: null,
  AND: [{ OR: [{ allottedTo: null }, { allottedTo: '' }] }, { OR: [{ requestId: null }, ...(requestId ? [{ requestId }] : [])] }],
})
