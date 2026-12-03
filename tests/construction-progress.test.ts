import { describe, expect, it } from 'vitest'
import { computeConstructionProgress, elevationYPercent } from '@/lib/construction-progress'

describe('computeConstructionProgress', () => {
  it('maps explicit slab milestones onto constructed floors and tracks whether the buyer floor is built', () => {
    const milestones = [
      { id: 'm1', name: 'Plinth Complete', sequence: 1, status: 'COMPLETED', completedAt: '2026-04-10T00:00:00Z' },
      { id: 'm2', name: '5th Slab Complete', sequence: 2, status: 'COMPLETED', completedAt: '2026-06-15T00:00:00Z', architectCertificateUrl: '/api/files/cert.pdf' },
      { id: 'm3', name: '10th Slab Complete', sequence: 3, status: 'PENDING' },
      { id: 'm4', name: '16th Slab Complete', sequence: 4, status: 'PENDING' },
      { id: 'm5', name: 'On Possession', sequence: 5, status: 'PENDING' },
    ]

    const lowerBuyer = computeConstructionProgress({ milestones, totalFloors: 16, buyerFloor: 4 })
    expect(lowerBuyer.constructedFloors).toBe(5)
    expect(lowerBuyer.buyerFloorConstructed).toBe(true)
    expect(lowerBuyer.overallPercent).toBe(40)
    expect(lowerBuyer.structurePercent).toBe(31) // 5 / 16 = 31%
    expect(lowerBuyer.currentStageLabel).toBe('5th Slab Complete completed')
    expect(lowerBuyer.nextStageLabel).toBe('10th Slab Complete')
    expect(lowerBuyer.timeline[1].hasCertificate).toBe(true)

    const upperBuyer = computeConstructionProgress({ milestones, totalFloors: 16, buyerFloor: 12 })
    expect(upperBuyer.buyerFloorConstructed).toBe(false)
  })

  it('interpolates smoothly for date-based or redevelopment schedules with no explicit slab numbers', () => {
    const milestones = [
      { id: 'd1', name: 'On Demolition', sequence: 1, status: 'COMPLETED' },
      { id: 'd2', name: '12 Month from Demolition', sequence: 2, status: 'COMPLETED' },
      { id: 'd3', name: '24 Month from Demolition', sequence: 3, status: 'PENDING' },
    ]
    const p = computeConstructionProgress({ milestones, totalFloors: 15, buyerFloor: 8 })
    expect(p.completedCount).toBe(2)
    expect(p.overallPercent).toBe(67)
    expect(p.constructedFloors).toBe(10)
    expect(p.buyerFloorConstructed).toBe(true)
  })
})

describe('elevationYPercent', () => {
  it('maps 0% to plinth line and 100% to roofline', () => {
    expect(elevationYPercent(0, 85, 10)).toBe(85)
    expect(elevationYPercent(100, 85, 10)).toBe(10)
    expect(elevationYPercent(50, 85, 10)).toBe(47.5)
  })
})
