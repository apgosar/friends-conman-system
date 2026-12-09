import { describe, it, expect } from 'vitest'
import { filterableDetails, levelRank, parkingLevels } from '@/lib/parking'
import { baysPerRow, bayBox, computeParkingLayout, hitTestParking, type BaySlot, type LevelInput } from '@/components/parking/parking-draw'

const two = [{ name: 'Level', key: 'level' }, { name: 'Number', key: 'number' }]
const slot = (level: string, number: string, sequence = 0) => ({ values: { level, number }, sequence })

describe('car park levels', () => {
  it('groups spaces by every detail but the last', () => {
    const levels = parkingLevels(two, [slot('Podium 1', '2'), slot('Podium 1', '1'), slot('Stilt', 'S-1')])
    expect(levels.map((l) => [l.label, l.slots.length])).toEqual([['Stilt', 1], ['Podium 1', 2]])
  })

  it('puts every space on one level when there is a single detail', () => {
    const levels = parkingLevels([{ name: 'Number', key: 'number' }], [{ values: { number: 'C-2' } }, { values: { number: 'C-1' } }])
    expect(levels).toHaveLength(1)
    expect(levels[0].label).toBe('All spaces')
    expect(levels[0].slots.map((s) => s.values.number)).toEqual(['C-1', 'C-2'])
  })

  it('joins several location details into the level name, and keeps spaces with none together', () => {
    const three = [{ name: 'Tower', key: 'tower' }, { name: 'Level', key: 'level' }, { name: 'Number', key: 'number' }]
    const levels = parkingLevels(three, [{ values: { tower: 'A', level: 'P1', number: '1' } }, { values: { number: '9' } }])
    expect(levels.map((l) => l.label).sort()).toEqual(['A · P1', 'Other spaces'])
  })

  it('stacks basements lowest (deepest first), then ground level, then the levels above in number order', () => {
    const names = ['Level 10', 'Podium 2', 'B1', 'Stilt', 'Basement 2', 'P1', 'Ground', 'Level 3', 'Open']
    const levels = parkingLevels(two, names.map((n) => slot(n, '1')))
    expect(levels.map((l) => l.label)).toEqual(['Basement 2', 'B1', 'Ground', 'Open', 'Stilt', 'Level 3', 'Level 10', 'P1', 'Podium 2'])
    expect(levelRank('Block A')[0]).toBe(2) // a word starting with B is not a basement
    expect(levelRank('Garden')[0]).toBe(2)
  })

  it('orders the spaces of a level by number, then by the order they were added', () => {
    const [level] = parkingLevels(two, [slot('P1', '10', 1), slot('P1', '2', 2), slot('P1', '', 4), slot('P1', '', 3)])
    expect(level.slots.map((s) => s.sequence)).toEqual([3, 4, 2, 1])
  })
})

const bays = (n: number, prefix: string, status = (i: number): BaySlot['status'] => (i % 3 === 0 ? 'SOLD' : 'AVAILABLE')): BaySlot[] =>
  Array.from({ length: n }, (_, i) => ({ id: `${prefix}${i}`, number: String(i + 1), status: status(i) }))

describe('car park layout', () => {
  const levels: LevelInput[] = [{ label: 'B1', slots: bays(7, 'b') }, { label: 'P1', slots: bays(30, 'p') }]

  it('puts every space on exactly one bay, two rows across a driveway, at most 12 in a row', () => {
    expect([1, 6, 7, 24, 200].map((n) => baysPerRow(n))).toEqual([1, 3, 4, 12, 12])
    expect([1, 6, 30, 200].map((n) => baysPerRow(n, true))).toEqual([1, 3, 6, 8])
    const layout = computeParkingLayout(levels, () => true)
    expect(layout.bays).toHaveLength(37)
    expect(new Set(layout.bays.map((b) => b.slot.id)).size).toBe(37)
    expect(layout.decks.map((d) => d.rows)).toEqual([2, 3])
    expect(layout.bays.filter((b) => b.car).length).toBe(layout.bays.filter((b) => b.slot.status !== 'AVAILABLE').length)
  })

  it('stacks the decks upwards and keeps the whole car park inside the picture', () => {
    const layout = computeParkingLayout(levels, () => true)
    expect(layout.decks[1].oy).toBeLessThan(layout.decks[0].oy)
    for (const b of layout.bays) {
      const box = bayBox(b)
      expect(box.left).toBeGreaterThanOrEqual(0)
      expect(box.top).toBeGreaterThanOrEqual(0)
      expect(box.right).toBeLessThanOrEqual(layout.logicalW)
      expect(box.bottom).toBeLessThanOrEqual(layout.logicalH)
    }
  })

  it('finds the bay under a point and nothing on the driveway', () => {
    const layout = computeParkingLayout(levels, () => true)
    for (const b of layout.bays) {
      const [x, y] = b.floor.reduce(([sx, sy], [px, py]) => [sx + px / 4, sy + py / 4], [0, 0])
      if (!b.car) expect(hitTestParking(layout, x, y)?.slot.id).toBe(b.slot.id)
    }
    const deck = layout.decks[0]
    const front = layout.bays.find((b) => b.deck === 0 && b.row === 0)!
    const back = layout.bays.find((b) => b.deck === 0 && b.row === 1 && b.col === front.col)!
    // on the driveway between the front row and the back row (past the roofs of the front row's cars)
    const mid: [number, number] = [front.floor[3][0] + 0.75 * (back.floor[0][0] - front.floor[3][0]), front.floor[3][1] + 0.75 * (back.floor[0][1] - front.floor[3][1])]
    expect(mid[1]).toBeLessThan(deck.oy)
    expect(hitTestParking(layout, ...mid)).toBeNull()
  })

  it('draws a narrower car park on a narrow screen', () => {
    const wide = computeParkingLayout(levels, () => true)
    const compact = computeParkingLayout(levels, () => true, true)
    expect(compact.logicalW).toBeLessThan(wide.logicalW * 0.75)
    for (const b of compact.bays) expect(bayBox(b).right).toBeLessThanOrEqual(compact.logicalW)
  })

  it('dims the spaces a filter leaves out, hides a level with none left, and lets the keyboard reach only what is shown', () => {
    const onlyFree = (s: BaySlot) => s.status === 'AVAILABLE'
    const layout = computeParkingLayout([...levels, { label: 'P2', slots: bays(4, 'q', () => 'SOLD') }], onlyFree)
    expect(layout.decks.map((d) => d.label)).toEqual(['B1', 'P1'])
    expect(layout.bays.some((b) => !b.matched)).toBe(true)
    const reachable = layout.nav.flat()
    expect(reachable.sort()).toEqual(layout.bays.filter((b) => b.matched).map((b) => b.slot.id).sort())
    expect(computeParkingLayout(levels, () => false).empty).toBe(true)
  })
})

describe('parking detail filters', () => {
  it('offers a filter for a detail whose values repeat, not for the detail that names the space', () => {
    const slots = ['P1', 'P1', 'P1', 'P2', 'P2', 'B1'].map((level, i) => ({ values: { level, number: `${level}-${i + 1}` } }))
    expect(filterableDetails(two, slots)).toEqual([{ field: two[0], values: ['B1', 'P1', 'P2'] }])
  })

  it('offers none for a detail with a single value, nor for the number, even when numbers restart on each level', () => {
    expect(filterableDetails(two, [{ values: { level: 'P1', number: '1' } }, { values: { level: 'P1', number: '2' } }, { values: { level: 'P1', number: '10' } }])).toEqual([])
  })

  it('still offers a small project its level filter', () => {
    const slots = [['S', '1'], ['S', '2'], ['O', '1'], ['O', '2']].map(([level, number]) => ({ values: { level, number } }))
    expect(filterableDetails(two, slots).map((d) => d.field.key)).toEqual(['level'])
  })
})

describe('car park filter highlight', () => {
  it('marks the layout as filtered only when a filter leaves spaces out', () => {
    const levels: LevelInput[] = [{ label: 'P1', slots: bays(6, 'p') }]
    expect(computeParkingLayout(levels, () => true).filtered).toBe(false)
    expect(computeParkingLayout(levels, (s) => s.status === 'AVAILABLE').filtered).toBe(true)
  })
})
