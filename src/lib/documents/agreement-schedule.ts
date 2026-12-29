import { fromPaise, sumRupees, toPaise } from '@/lib/money'
import { bookingDemandOf, isStandaloneCharge } from '@/lib/payment-plans'

/**
 * The full payment schedule for a sale agreement. A sale made after some milestones are completed owes them as ONE demand on the
 * latest completed one (see catchUpPrincipal), which is right for demands and the ledger but not for the agreement: there every
 * stage of the project's payment plan is listed. The merged demand is split back into its stages here, for the document only.
 */

/** A payment plan as loaded by loadPlansForSale: its stages in order, the default plan first. */
export interface AgreementPlan {
  bookingPercent: number
  items: { milestoneId: string; percentOfAV: number; milestone: { name: string; status: string } }[]
}

/** What the split needs of a demand (the amounts are Decimals when they come from the database). */
interface Demand {
  milestoneId: string | null
  description: string
  principalAmount: unknown
  gstAmount: unknown
  autoRaise: boolean
  raiseOn: Date | null
}
export interface ScheduleLine { description: string; principalAmount: number; gstAmount: number; autoRaise: boolean; raiseOn: Date | null }

const toLine = (d: Demand): ScheduleLine =>
  ({ description: d.description, principalAmount: Number(d.principalAmount), gstAmount: Number(d.gstAmount), autoRaise: d.autoRaise, raiseOn: d.raiseOn })

/** One demand as the stages it covers. The GST is shared in proportion, and the last stage takes the rest, so the parts add up to the demand to the paisa. */
function split(demand: Demand, stages: { name: string; principal: number }[]): ScheduleLine[] {
  const principal = Number(demand.principalAmount)
  const gst = toPaise(Number(demand.gstAmount))
  const before = stages.map((s) => ({ description: s.name, principalAmount: s.principal, gstAmount: fromPaise(Math.round((gst * s.principal) / principal)), autoRaise: false, raiseOn: null }))
  return [...before, {
    ...toLine(demand),
    principalAmount: fromPaise(toPaise(principal) - toPaise(sumRupees(before.map((s) => s.principalAmount)))),
    gstAmount: fromPaise(gst - toPaise(sumRupees(before.map((s) => s.gstAmount)))),
  }]
}

/**
 * The sale's instalments with every stage of this plan, or null when the sale was not made with it. `exact`: every demand must be
 * what the plan asks for; without it only a merged demand must (the later stages of the plan may have changed since the sale).
 */
function expandWith(plan: AgreementPlan, agreementValue: number, booking: Demand, instalments: Demand[], exact: boolean): ScheduleLine[] | null {
  const position = new Map(plan.items.map((item, i) => [item.milestoneId, i]))
  if (instalments.some((d) => !d.milestoneId || !position.has(d.milestoneId))) return null
  const ordered = instalments.map((demand) => ({ demand, at: position.get(demand.milestoneId!)! })).sort((a, b) => a.at - b.at)
  const share = (percent: number) => Math.round((agreementValue * percent) / 100)

  const lines = [toLine(booking)]
  let asked = Number(booking.principalAmount) // what the sale has asked for up to here
  let planned = share(plan.bookingPercent) // what the plan asks for up to here
  let next = 0
  for (const { demand, at } of ordered) {
    const total = asked + Number(demand.principalAmount)
    const missing: { name: string; principal: number }[] = []
    let completed = plan.items[at].milestone.status === 'COMPLETED' // only completed stages are ever merged, onto a completed one
    for (const item of plan.items.slice(next, at)) {
      planned += share(item.percentOfAV)
      // A booking above or below the plan's percentage is made up on the next stage; a stage it already covers is not listed
      const principal = fromPaise(toPaise(planned) - toPaise(asked))
      if (principal <= 0) continue
      if (item.milestone.status !== 'COMPLETED') completed = false
      missing.push({ name: item.milestone.name, principal })
      asked = planned
    }
    planned += share(plan.items[at].percentOfAV)
    const fits = Math.abs(total - planned) <= plan.items.length + 1 // the rounding of its stages
    const merged = missing.length > 0 && completed
    if (exact ? !fits || (missing.length > 0 && !merged) : merged && !fits) return null
    if (merged) {
      lines.push(...split(demand, missing))
    } else {
      lines.push(toLine(demand))
    }
    asked = total
    next = at + 1
  }
  return lines
}

/**
 * The payment schedule a sale agreement shows: the booking with the sale's own amount, every stage of its plan, then the charges.
 * The sale does not record its plan, so the one that fits its demands is used, the default if several do. The demands are
 * shown as they are for a date-based sale, and when no plan fits, for example because the plan was changed after the sale.
 */
export function agreementSchedule(sale: { agreementValue: unknown; paymentSchedules: Demand[] }, plans: AgreementPlan[]): ScheduleLine[] {
  const demands = sale.paymentSchedules
  const asSaved = demands.map(toLine)
  const price = demands.filter((d) => !isStandaloneCharge(d.description))
  const booking = bookingDemandOf(price)
  if (!booking || booking.milestoneId || price.some((d) => d.autoRaise)) return asSaved
  const instalments = price.filter((d) => d !== booking && Number(d.principalAmount) > 0)
  for (const exact of [true, false]) {
    for (const plan of plans) {
      const full = expandWith(plan, Number(sale.agreementValue), booking, instalments, exact)
      if (full) return [...full, ...demands.filter((d) => isStandaloneCharge(d.description)).map(toLine)]
    }
  }
  return asSaved
}
