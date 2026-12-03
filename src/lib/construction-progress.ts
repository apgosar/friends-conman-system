import { orderMilestones } from '@/lib/payment-plans'

/**
 * Pure, client- and server-safe construction progress calculator for the Customer Portal.
 *
 * Maps a project's `ConstructionMilestone`s onto:
 *   - `overallPercent` (0..100): overall milestone completion across the project
 *   - `structurePercent` (0..100): vertical structural height from Plinth (0%) to Roofline (100%)
 *   - `constructedFloors` (0..totalFloors): how many floors of the tower are structurally built so far
 *   - `plinthCompleted`: whether foundation / plinth / initial demolition work has completed
 *   - `buyerFloorConstructed`: whether construction has reached or passed the buyer's own floor
 *
 * Works seamlessly for both slab-named milestones ("Plinth", "5th Slab", "16th Slab", "Possession") and
 * date-based / redevelopment milestones ("On Demolition", "12 Month from Demolition", "24 Month from Demolition").
 */

export interface MilestoneProgressInput {
  id: string
  name: string
  sequence: number
  status: string
  plannedDate?: Date | string | null
  completedAt?: Date | string | null
  actualDate?: Date | string | null
  architectCertificateUrl?: string | null
}

export interface MilestoneTimelineItem {
  id: string
  name: string
  status: string
  completedDate: string | null
  plannedDate: string | null
  hasCertificate: boolean
  /** Structural height (0..100%) reached when this milestone completes — used by the interactive scrubber */
  structurePercentAtStage: number
  constructedFloorsAtStage: number
}

export interface ConstructionProgressSummary {
  totalFloors: number
  buyerFloor: number
  overallPercent: number
  structurePercent: number
  constructedFloors: number
  plinthCompleted: boolean
  buyerFloorConstructed: boolean
  currentStageLabel: string
  nextStageLabel: string | null
  completedCount: number
  totalCount: number
  timeline: MilestoneTimelineItem[]
}

const parseSlabFloor = (name: string): number | null => {
  const m = name.match(/(\d+)\s*(?:st|nd|rd|th)?\s*(?:floor\s*)?slab/i) ?? name.match(/slab\s*(\d+)/i)
  return m ? Number(m[1]) : null
}

const isFoundationOrPlinth = (name: string): boolean =>
  /\b(plinth|foundation|excavation|footing|piling|demolition|basement|podium)\b/i.test(name)

const isPostStructureStage = (name: string): boolean =>
  /\b(brick\s*work|plaster|flooring|tiling|finishing|lift|terrace|waterproof|painting|oc|occupancy|possession|handover|fit\s*out)\b/i.test(name)

const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v))

export function computeConstructionProgress(args: {
  milestones: MilestoneProgressInput[]
  plans?: { items: { milestoneId: string; sequence: number }[] }[]
  totalFloors: number
  buyerFloor: number
}): ConstructionProgressSummary {
  const totalFloors = Math.max(1, args.totalFloors)
  const buyerFloor = clamp(args.buyerFloor, 0, totalFloors)

  const ordered = args.plans && args.plans.length > 0
    ? orderMilestones(args.milestones, args.plans)
    : [...args.milestones].sort((a, b) => a.sequence - b.sequence)

  const totalCount = ordered.length
  if (totalCount === 0) {
    return {
      totalFloors,
      buyerFloor,
      overallPercent: 0,
      structurePercent: 0,
      constructedFloors: 0,
      plinthCompleted: false,
      buyerFloorConstructed: false,
      currentStageLabel: 'Construction yet to begin',
      nextStageLabel: null,
      completedCount: 0,
      totalCount: 0,
      timeline: [],
    }
  }

  const hasExplicitSlabs = ordered.some((m) => parseSlabFloor(m.name) !== null)

  // Assign a monotonic structural floor target (0..totalFloors) to each milestone in order
  let runningFloors = 0
  const timeline: MilestoneTimelineItem[] = ordered.map((m, idx) => {
    let stageFloors: number
    if (hasExplicitSlabs) {
      const slab = parseSlabFloor(m.name)
      if (slab !== null) {
        stageFloors = clamp(slab, 0, totalFloors)
      } else if (isPostStructureStage(m.name)) {
        stageFloors = totalFloors
      } else if (isFoundationOrPlinth(m.name)) {
        stageFloors = Math.max(runningFloors, 0)
      } else {
        // Intermediate non-slab stage: keep at least runningFloors, or interpolate gently
        const ratio = (idx + 1) / totalCount
        stageFloors = Math.max(runningFloors, Math.round(ratio * totalFloors))
      }
    } else {
      // Date-based or stage-based schedule with no explicit "Nth Slab" names:
      // first foundation/demolition milestone marks plinth (floor 0 + base), subsequent milestones rise smoothly to totalFloors
      if (idx === 0 && isFoundationOrPlinth(m.name)) {
        stageFloors = Math.max(1, Math.round(totalFloors * (1 / Math.max(totalCount, 2)) * 0.5))
      } else if (isPostStructureStage(m.name) || idx === totalCount - 1) {
        stageFloors = totalFloors
      } else {
        stageFloors = Math.round(((idx + 1) / totalCount) * totalFloors)
      }
    }

    runningFloors = Math.max(runningFloors, clamp(stageFloors, 0, totalFloors))
    const structurePercentAtStage = clamp(Math.round((runningFloors / totalFloors) * 100), 0, 100)
    const doneDate = m.completedAt ?? m.actualDate ?? null

    return {
      id: m.id,
      name: m.name,
      status: m.status,
      completedDate: doneDate ? new Date(doneDate).toISOString() : null,
      plannedDate: m.plannedDate ? new Date(m.plannedDate).toISOString() : null,
      hasCertificate: Boolean(m.architectCertificateUrl && m.status === 'COMPLETED'),
      structurePercentAtStage: m.status === 'COMPLETED' || runningFloors > 0 ? structurePercentAtStage : (isFoundationOrPlinth(m.name) ? 5 : structurePercentAtStage),
      constructedFloorsAtStage: runningFloors,
    }
  })

  const completedItems = timeline.filter((t) => t.status === 'COMPLETED')
  const completedCount = completedItems.length
  const overallPercent = Math.round((completedCount / totalCount) * 100)

  const lastDone = completedItems.length > 0 ? completedItems[completedItems.length - 1] : null
  const nextPending = timeline.find((t) => t.status !== 'COMPLETED') ?? null

  const plinthCompleted = completedCount > 0
  const constructedFloors = lastDone ? lastDone.constructedFloorsAtStage : 0
  // Even when Plinth (floor 0) is completed before 1st Slab, show a 6% plinth base on the 2D elevation render
  const structurePercent = lastDone
    ? Math.max(plinthCompleted ? 6 : 0, lastDone.structurePercentAtStage)
    : 0

  const buyerFloorConstructed = buyerFloor === 0 ? plinthCompleted : constructedFloors >= buyerFloor

  return {
    totalFloors,
    buyerFloor,
    overallPercent,
    structurePercent,
    constructedFloors,
    plinthCompleted,
    buyerFloorConstructed,
    currentStageLabel: lastDone ? `${lastDone.name} completed` : 'Construction yet to begin',
    nextStageLabel: nextPending ? nextPending.name : null,
    completedCount,
    totalCount,
    timeline,
  }
}

/** Vertical Y coordinate (% from top of the 2D building render image) for a given structural progress % (0..100). */
export function elevationYPercent(structurePercent: number, plinthPercent: number, roofPercent: number): number {
  const p = clamp(plinthPercent, 10, 98)
  const r = clamp(roofPercent, 2, p - 5)
  const t = clamp(structurePercent, 0, 100) / 100
  return Number((p - t * (p - r)).toFixed(2))
}
