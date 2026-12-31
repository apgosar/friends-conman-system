import { describe, it, expect } from 'vitest'
import { belowMinimum, priceAtRate, ratePerSqft, type MinimumPrices } from '@/lib/minimum-price'

const flat = { category: 'FLAT', carpetAreaSqft: 800 }
const shop = { category: 'SHOP', carpetAreaSqft: 200 }
const none: MinimumPrices = { minRateResidential: null, minValueResidential: null, minRateCommercial: null, minValueCommercial: null }

describe('the rate per sq ft of a sale', () => {
  it('is the agreement value over the carpet area', () => {
    expect(ratePerSqft(9_000_000, flat)).toBe(11_250)
    expect(ratePerSqft(10_000_000, { category: 'FLAT', carpetAreaSqft: 650.5 })).toBe(15_372.79)
  })
  it('is left out when there is no price or no area', () => {
    for (const price of [0, -5, NaN]) expect(ratePerSqft(price, flat)).toBeNull()
    expect(ratePerSqft(9_000_000, { category: 'FLAT', carpetAreaSqft: 0 })).toBeNull()
  })
  it('is left out for a redevelopment sale, whose price is only for the extra area', () => {
    expect(ratePerSqft(2_000_000, flat, 'REDEVELOPMENT')).toBeNull()
    expect(belowMinimum({ ...none, minRateResidential: 11_500 }, 2_000_000, flat, 'REDEVELOPMENT')).toEqual([])
    expect(ratePerSqft(9_000_000, flat, 'FRESH')).toBe(11_250)
  })
})

describe('the agreement value at a rate', () => {
  it('is the rate times the carpet area, in whole rupees', () => {
    expect(priceAtRate(11_250, 800)).toBe(9_000_000)
    expect(priceAtRate(11_111.11, 450)).toBe(5_000_000) // 49,99,999.50
    expect(priceAtRate(12_345.67, 333.3)).toBe(4_114_812)
  })
  it('is never below the minimum when the rate is the minimum', () => {
    for (const area of [450, 650.55, 333.3, 701.01]) for (const rate of [11_500, 11_500.1, 9_999.99]) {
      expect(belowMinimum({ ...none, minRateResidential: rate }, priceAtRate(rate, area), { category: 'FLAT', carpetAreaSqft: area })).toEqual([])
    }
  })
})

describe('a price below the minimum of the project', () => {
  const rate = { ...none, minRateResidential: 11_500 }
  it('says nothing without a minimum', () => {
    expect(belowMinimum(none, 1, flat)).toEqual([])
  })
  it('compares the rate, and says what the price would be at the minimum', () => {
    expect(belowMinimum(rate, 9_000_000, flat)).toEqual(["₹11,250 per sq ft is below this project's residential minimum of ₹11,500. At the minimum, the agreement value would be ₹92,00,000"])
    expect(belowMinimum(rate, 9_200_000, flat)).toEqual([]) // exactly the minimum is fine
    expect(belowMinimum(rate, 9_200_001, flat)).toEqual([])
  })
  it('never says that a rate is below itself, for a price a little short', () => {
    expect(belowMinimum(rate, 9_199_999, flat)[0]).toContain('₹11,499.99 per sq ft is below')
  })
  it('is not caught out by an area that is not a whole number', () => {
    const odd = { category: 'FLAT', carpetAreaSqft: 650.55 }
    const min = { ...none, minRateResidential: 11_500.1 }
    expect(belowMinimum(min, 7_481_390.06, odd)).toEqual([]) // 11,500.10 x 650.55 = 74,81,390.055, to the paisa
    expect(belowMinimum(min, 7_481_390.05, odd)).toHaveLength(1)
  })
  it('compares the agreement value, on its own or besides the rate', () => {
    const value = { ...none, minValueResidential: 9_500_000 }
    expect(belowMinimum(value, 9_000_000, flat)).toEqual(["The agreement value of ₹90,00,000 is below this project's residential minimum of ₹95,00,000"])
    expect(belowMinimum(value, 9_500_000, flat)).toEqual([])
    expect(belowMinimum({ ...value, ...rate, minValueResidential: 9_500_000 }, 9_000_000, flat)).toHaveLength(2)
    expect(belowMinimum({ ...rate, minValueResidential: 9_500_000 }, 9_300_000, flat)).toHaveLength(1) // above one, below the other
  })
  it('uses the commercial minimum for shops and offices, and the residential one for flats', () => {
    const both = { ...rate, minRateCommercial: 25_000 }
    expect(belowMinimum(both, 4_000_000, shop)[0]).toContain("below this project's commercial minimum of ₹25,000")
    expect(belowMinimum(both, 4_000_000, { ...shop, category: 'OFFICE' })).toHaveLength(1)
    expect(belowMinimum(both, 5_000_000, shop)).toEqual([])
    expect(belowMinimum(rate, 1_000_000, shop)).toEqual([]) // only the flats have a minimum
  })
})
