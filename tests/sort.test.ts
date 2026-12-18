import { describe, it, expect } from 'vitest'
import { byUnitNumber, compareText } from '@/lib/sort'
import { compareText as parkingCompareText } from '@/lib/parking'

describe('unit number order', () => {
  it('puts shop 2 before shop 10, the way people count', () => {
    const shops = ['SHOP NO 1', 'SHOP NO 10', 'SHOP NO 11', 'SHOP NO 2', 'SHOP NO 15', 'SHOP NO 3', 'SHOP NO 9']
    expect(shops.map((unitNumber) => ({ unitNumber })).sort(byUnitNumber).map((u) => u.unitNumber))
      .toEqual(['SHOP NO 1', 'SHOP NO 2', 'SHOP NO 3', 'SHOP NO 9', 'SHOP NO 10', 'SHOP NO 11', 'SHOP NO 15'])
  })

  it('orders flats across a floor change and plain numbers', () => {
    expect(['A-1001', 'A-504', 'A-901', 'A-505'].sort(compareText)).toEqual(['A-504', 'A-505', 'A-901', 'A-1001'])
    expect(['1201', '101', '1101', '201'].sort(compareText)).toEqual(['101', '201', '1101', '1201'])
  })

  it('ignores case and keeps wings apart', () => {
    expect(compareText('shop no 2', 'SHOP NO 2')).toBe(0)
    expect(['B-101', 'A-1001', 'A-101'].sort(compareText)).toEqual(['A-101', 'A-1001', 'B-101'])
  })

  it('is the same order the parking screens use', () => {
    expect(parkingCompareText).toBe(compareText)
  })
})
