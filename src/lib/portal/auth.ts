import { cookies } from 'next/headers'
import type { NextRequest } from 'next/server'
import type { ZodSchema } from 'zod'
import { apiError, apiServerError } from '@/lib/api-error'
import { prisma } from '@/lib/db'
import { isAnonymized } from '@/lib/dpdp-compliance'
import { fail, HttpError } from '@/lib/errors'
import { SCHEDULE_ORDER } from '@/lib/payment-plans'
import { whatsappDigits } from '@/lib/phone'
import { activeSale } from '@/lib/soft-delete'
import { byUnitNumber } from '@/lib/sort'
import { parseBody } from '@/lib/validate'
import { PORTAL_COOKIE, verifyPortalToken } from './session'

export interface PortalSaleSummary {
  saleId: string
  saleNumber: string
  projectId: string
  projectName: string
  unitNumber: string
  configuration: string
  buyerId: string | null
  buyerName: string
  whatsappNumber: string
}

/**
 * Find every active sale where a non-anonymized Buyer or redevelopment Tenant has a mobile number matching
 * `phoneDigits`. Uses a trailing-digits DB filter to keep the query fast, then verifies exact `whatsappDigits` match.
 */
export async function findPortalSalesSummaryByPhone(phoneDigits: string): Promise<PortalSaleSummary[]> {
  if (!phoneDigits || phoneDigits.length < 8) return []
  const tail = phoneDigits.slice(-8)

  const sales = await prisma.sale.findMany({
    where: {
      ...activeSale,
      OR: [
        { buyers: { some: { whatsappNumber: { contains: tail } } } },
        { tenant: { whatsappNumber: { contains: tail } } },
      ],
    },
    orderBy: { bookingDate: 'desc' },
    select: {
      id: true,
      saleNumber: true,
      projectId: true,
      project: { select: { name: true } },
      unit: { select: { unitNumber: true, configuration: true } },
      buyers: {
        orderBy: { sequence: 'asc' },
        select: { id: true, fullName: true, whatsappNumber: true, isPrimary: true },
      },
      tenant: {
        select: { name: true, whatsappNumber: true },
      },
    },
  })

  const out: PortalSaleSummary[] = []
  for (const s of sales) {
    const matchedBuyer = s.buyers.find(
      (b) => !isAnonymized(b.fullName) && b.whatsappNumber && whatsappDigits(b.whatsappNumber) === phoneDigits,
    )
    const matchedTenant = !matchedBuyer && s.tenant?.whatsappNumber && whatsappDigits(s.tenant.whatsappNumber) === phoneDigits
      ? s.tenant
      : null

    if (!matchedBuyer && !matchedTenant) continue

    out.push({
      saleId: s.id,
      saleNumber: s.saleNumber,
      projectId: s.projectId,
      projectName: s.project.name,
      unitNumber: s.unit.unitNumber,
      configuration: s.unit.configuration,
      buyerId: matchedBuyer?.id ?? null,
      buyerName: matchedBuyer?.fullName ?? matchedTenant?.name ?? 'Customer',
      whatsappNumber: matchedBuyer?.whatsappNumber ?? matchedTenant?.whatsappNumber ?? `+${phoneDigits}`,
    })
  }

  return out
}

/** Load one active sale in full for the Customer Portal, only if `phoneDigits` owns it. */
export async function loadPortalSaleForPhone(saleId: string, phoneDigits: string) {
  const summaries = await findPortalSalesSummaryByPhone(phoneDigits)
  const owned = summaries.find((s) => s.saleId === saleId)
  if (!owned) return null

  const sale = await prisma.sale.findFirst({
    where: { id: saleId, ...activeSale },
    include: {
      project: {
        include: {
          company: {
            select: {
              name: true,
              address: true,
              contactNumbers: true,
              letterheadUrl: true,
              quoteMarginTopMm: true,
              quoteMarginBottomMm: true,
            },
          },
          parkingFields: { orderBy: { sequence: 'asc' } },
          bankAccounts: { orderBy: { sequence: 'asc' } },
          milestones: { orderBy: { sequence: 'asc' } },
          paymentPlans: { include: { items: { select: { milestoneId: true, sequence: true } } } },
        },
      },
      parkingSlots: { orderBy: { sequence: 'asc' } },
      unit: {
        include: {
          unitType: { select: { floorPlanUrl: true } },
          floor: {
            include: {
              wing: {
                include: {
                  floors: {
                    orderBy: { floorNumber: 'asc' },
                    include: {
                      units: {
                        orderBy: { unitNumber: 'asc' },
                        select: {
                          id: true,
                          unitNumber: true,
                          configuration: true,
                          category: true,
                          carpetAreaSqft: true,
                          builtupAreaSqft: true,
                        },
                      },
                    },
                  },
                },
              },
            },
          },
        },
      },
      buyers: {
        orderBy: { sequence: 'asc' },
        include: {
          kycDocuments: {
            select: { id: true, docType: true, status: true },
          },
        },
      },
      paymentSchedules: {
        include: {
          milestone: true,
          payments: true,
          interestWaivers: true,
        },
        orderBy: SCHEDULE_ORDER,
      },
      paymentProofs: { orderBy: { createdAt: 'desc' } },
      documents: {
        where: { deletedAt: null },
        include: { template: { select: { name: true } } },
        orderBy: { createdAt: 'desc' },
      },
      tenant: true,
    },
  })

  if (!sale) return null
  for (const f of sale.unit.floor.wing.floors) f.units.sort(byUnitNumber) // SHOP NO 2 before SHOP NO 10
  return { sale, owned, allSales: summaries }
}

export interface PortalContext {
  phone: string
  buyerName: string
  sales: PortalSaleSummary[]
}

/** Read the current Customer Portal session from `cookies()` on a server page, or return null when signed out. */
export async function getPortalContext(): Promise<PortalContext | null> {
  const store = await cookies()
  const raw = store.get(PORTAL_COOKIE)?.value
  const verified = await verifyPortalToken(raw)
  if (!verified) return null

  const sales = await findPortalSalesSummaryByPhone(verified.phone)
  if (sales.length === 0) return null

  return {
    phone: verified.phone,
    buyerName: sales[0].buyerName,
    sales,
  }
}

export interface PortalRouteContext<P> {
  req: NextRequest
  portal: PortalContext
  params: P
  body: <T>(schema: ZodSchema<T>) => Promise<T>
  /** Verify `saleId` belongs to the signed-in buyer, or throw 404. */
  requireOwnedSale: (saleId: string) => PortalSaleSummary
}

/**
 * API route wrapper for Customer Portal endpoints (`/api/portal/...`), mirroring `route()` from `src/lib/route.ts`.
 * Enforces an active `neev_portal_session` cookie and active sale ownership on every request.
 */
export function portalRoute<P = Record<string, never>>(handler: (ctx: PortalRouteContext<P>) => Promise<Response>) {
  return async (req: NextRequest, props?: { params: Promise<P> }): Promise<Response> => {
    const raw = req.cookies.get(PORTAL_COOKIE)?.value
    const verified = await verifyPortalToken(raw)
    if (!verified) return apiError('unauthorized')

    const sales = await findPortalSalesSummaryByPhone(verified.phone)
    if (sales.length === 0) return apiError('unauthorized')

    const portal: PortalContext = {
      phone: verified.phone,
      buyerName: sales[0].buyerName,
      sales,
    }

    try {
      const params = (props ? await props.params : {}) as P
      const body = async <T>(schema: ZodSchema<T>): Promise<T> => {
        const parsed = await parseBody(req, schema)
        if (parsed.error) throw parsed.error
        return parsed.data
      }
      const requireOwnedSale = (saleId: string): PortalSaleSummary => {
        const found = sales.find((s) => s.saleId === saleId)
        if (!found) throw fail('notFound', 'Booking not found')
        return found
      }
      return await handler({ req, portal, params, body, requireOwnedSale })
    } catch (err) {
      if (err instanceof Response) return err
      if (err instanceof HttpError) return apiError(err.kind, err.message)
      return apiServerError(err, `${req.method} ${req.nextUrl.pathname}`)
    }
  }
}
