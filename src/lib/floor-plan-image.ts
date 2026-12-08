import { logger } from '@/lib/logger'
import fs from 'fs'
import path from 'path'
import { typicalFloorPlanFile } from '@/lib/floor-plan'
import { readStoredFile } from '@/lib/storage/files'

const MIME_BY_EXT: Record<string, string> = { '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.webp': 'image/webp' }

/** The typical 1/2/3 BHK plan bundled with the app (a PNG) for a configuration such as "2 BHK"; a 1 BHK plan when the configuration names no size. */
export function readTypicalFloorPlan(configuration: string): Buffer {
  return fs.readFileSync(path.join(process.cwd(), 'public', typicalFloorPlanFile(configuration) ?? 'floorplan-1bhk.png'))
}

/**
 * The floor plan to print on a quote, as a data URI. Uses the unit type's own uploaded plan when it has one,
 * otherwise falls back to the generic 1/2/3 BHK picture bundled with the app. Returns '' if neither can be read.
 */
export async function floorPlanDataUri(unit: { configuration: string; unitType?: { floorPlanUrl: string | null } | null }): Promise<string> {
  try {
    const url = unit.unitType?.floorPlanUrl
    if (url) {
      const buffer = await readStoredFile(url)
      const mime = MIME_BY_EXT[path.extname(url).toLowerCase()] ?? 'image/png'
      return `data:${mime};base64,${buffer.toString('base64')}`
    }
  } catch (e) {
    logger.warn({ err: e }, 'Could not load the unit type floor plan, using the generic one')
  }
  try {
    return `data:image/png;base64,${readTypicalFloorPlan(unit.configuration).toString('base64')}`
  } catch (e) {
    logger.warn({ err: e }, 'Could not load floor plan for PDF')
    return ''
  }
}
