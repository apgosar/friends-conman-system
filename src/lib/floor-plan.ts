// Validation for floor-plan images uploaded for a unit type.
import { fileTypeOf } from '@/lib/file-type'

export const FLOOR_PLAN_LIMITS = { maxBytes: 5 * 1024 * 1024 }
export const FLOOR_PLAN_ACCEPT = '.png,.jpg,.jpeg,.webp,image/png,image/jpeg,image/webp'

export class FloorPlanError extends Error {}

/**
 * The bundled picture of a typical 1, 2 or 3 BHK layout (a file in public/), shown when a flat's unit type has no plan of
 * its own: on the building view, on a quote and on the Customer Portal. Null for a shop, an office or any other layout.
 */
export function typicalFloorPlanFile(configuration: string): string | null {
  const bhk = /^\s*(\d+)/.exec(configuration)
  if (!bhk) return null
  return `floorplan-${Math.min(3, Math.max(1, Number(bhk[1])))}bhk.png`
}

/** Accept PNG / JPG / WebP up to 5 MB, judged by the file's real contents rather than its name. `label` names it in the messages (a floor plan, a letterhead). */
export function validateFloorPlan(buffer: Buffer, label = 'Floor plan'): { ext: string; mime: string } {
  if (buffer.length === 0) throw new FloorPlanError(`The ${label.toLowerCase()} file is empty`)
  if (buffer.length > FLOOR_PLAN_LIMITS.maxBytes) {
    throw new FloorPlanError(`${label} is too large (${(buffer.length / 1024 / 1024).toFixed(1)} MB). Maximum is 5 MB`)
  }
  const sig = fileTypeOf(buffer)
  if (!sig || sig.ext === 'pdf') throw new FloorPlanError(`${label} must be a PNG, JPG or WebP image`)
  return { ext: sig.ext, mime: sig.mime }
}
