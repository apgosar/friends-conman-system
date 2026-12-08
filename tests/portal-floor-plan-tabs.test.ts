import { existsSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { typicalFloorPlanFile } from '@/lib/floor-plan'
import { PORTAL_TABS, portalTabOf } from '@/lib/portal/tabs'

describe('typicalFloorPlanFile', () => {
  it('picks the bundled plan for the size, capped at 3 BHK', () => {
    expect(typicalFloorPlanFile('1 BHK')).toBe('floorplan-1bhk.png')
    expect(typicalFloorPlanFile(' 2BHK')).toBe('floorplan-2bhk.png')
    expect(typicalFloorPlanFile('3 BHK + Study')).toBe('floorplan-3bhk.png')
    expect(typicalFloorPlanFile('5 BHK')).toBe('floorplan-3bhk.png')
  })

  it('has none for a unit that is not sized in BHK (a shop, an office)', () => {
    expect(typicalFloorPlanFile('Shop')).toBeNull()
    expect(typicalFloorPlanFile('')).toBeNull()
  })

  it('every plan it can name is bundled in public/', () => {
    for (const c of ['1 BHK', '2 BHK', '3 BHK']) expect(existsSync(join(process.cwd(), 'public', typicalFloorPlanFile(c)!))).toBe(true)
  })
})

describe('portalTabOf', () => {
  it('accepts only the portal tabs, so ?tab= cannot be anything else', () => {
    for (const tab of PORTAL_TABS) expect(portalTabOf(tab)).toBe(tab)
    expect(portalTabOf('admin')).toBeUndefined()
    expect(portalTabOf(['ledger'])).toBeUndefined()
    expect(portalTabOf(undefined)).toBeUndefined()
  })
})
