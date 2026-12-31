import { formatRupees } from '@/lib/format'
import { fromPaise, round2, toPaise } from '@/lib/money'
import { unitTypeOfCategory } from '@/lib/payment-plans'

/**
 * What a sale comes to per sq ft, and whether that is below the lowest price its project sells at (Edit project, Tax and pricing).
 * A price below the minimum is pointed out, never refused. The area is the RERA carpet area, as everywhere else in the app.
 * Client-safe: the sale form, the quote and the approval of a sale use the same rule and the same words.
 */
export interface MinimumPrices {
  minRateResidential: number | null
  minValueResidential: number | null
  minRateCommercial: number | null
  minValueCommercial: number | null
}

export interface PricedUnit { category: string; carpetAreaSqft: number }

export const minimumPricesOf = ({ minRateResidential, minValueResidential, minRateCommercial, minValueCommercial }: MinimumPrices): MinimumPrices =>
  ({ minRateResidential, minValueResidential, minRateCommercial, minValueCommercial })

/**
 * Rupees per sq ft of carpet area. Null when there is nothing to divide, and for a redevelopment sale: its price is only for the
 * tenant's extra area, so dividing it by the whole flat would say nothing.
 */
export function ratePerSqft(agreementValue: number, unit: PricedUnit, saleType?: string): number | null {
  if (saleType === 'REDEVELOPMENT' || !(agreementValue > 0) || !(unit.carpetAreaSqft > 0)) return null
  return round2(agreementValue / unit.carpetAreaSqft)
}

const exactPriceAt = (rate: number, carpetAreaSqft: number) => Math.round(toPaise(rate) * carpetAreaSqft) // in paise

/** The agreement value at a rate per sq ft, in whole rupees. Rounded up, so that the price at the minimum rate is never below the minimum. */
export const priceAtRate = (rate: number, carpetAreaSqft: number): number => Math.ceil(fromPaise(exactPriceAt(rate, carpetAreaSqft)))

/** What to say about a price below the project's minimum: one sentence for the rate, one for the agreement value. Empty when it is not below. */
export function belowMinimum(minimum: MinimumPrices, agreementValue: number, unit: PricedUnit, saleType?: string): string[] {
  const rate = ratePerSqft(agreementValue, unit, saleType)
  if (rate === null) return []
  const commercial = unitTypeOfCategory(unit.category) === 'COMMERCIAL'
  const minRate = commercial ? minimum.minRateCommercial : minimum.minRateResidential
  const minValue = commercial ? minimum.minValueCommercial : minimum.minValueResidential
  const whose = `this project's ${commercial ? 'commercial' : 'residential'} minimum of`

  const said: string[] = []
  // The prices are compared, not the rounded rates: a price of exactly the minimum rate x area is not below it
  if (minRate && toPaise(agreementValue) < exactPriceAt(minRate, unit.carpetAreaSqft)) {
    const shown = Math.min(rate, round2(minRate - 0.01)) // a few rupees short can round to the minimum itself
    said.push(`${formatRupees(shown)} per sq ft is below ${whose} ${formatRupees(minRate)}. At the minimum, the agreement value would be ${formatRupees(priceAtRate(minRate, unit.carpetAreaSqft))}`)
  }
  if (minValue && toPaise(agreementValue) < toPaise(minValue)) said.push(`The agreement value of ${formatRupees(agreementValue)} is below ${whose} ${formatRupees(minValue)}`)
  return said
}
