'use client'

import { X } from 'lucide-react'
import Link from 'next/link'
import { useEffect, useMemo, useRef, useState, type CSSProperties } from 'react'
import { Button, StatusBadge } from '@/components/ui'
import IsoStage, { type IsoScene } from '@/components/projects/IsoStage'
import { PARKING_COLORS, PARKING_STATUS } from '@/lib/status'
import { plural } from '@/lib/errors'
import { parkingLevels, slotLabel, slotStatus, type ParkingFieldDef } from '@/lib/parking'
import { bayBox, computeParkingLayout, drawParkingOverlay, drawParkingScene, hitTestParking, type BaySlot } from './parking-draw'
import type { ParkingRow } from './ParkingManager'

/** Custom properties that tint an element in a parking status colour (read by building.css, as the unit tint is). */
const parkingTint = (status: string): CSSProperties => {
  const c = PARKING_COLORS[status] ?? PARKING_COLORS.SOLD
  return { '--tint-fill': c.fill, '--tint-stroke': c.stroke, '--tint-top': c.top } as CSSProperties
}

interface Props {
  fields: ParkingFieldDef[]
  /** The spaces on show (the detail filters applied); the status filter only dims. */
  rows: ParkingRow[]
  matches: (row: ParkingRow) => boolean
  selectedId: string | null
  onSelect: (id: string | null) => void
  canEdit: boolean
  onEdit: (row: ParkingRow) => void
  onRemove: (row: ParkingRow) => void
  onClearFilters: () => void
  sceneKey: string
}

/** The project's parking in 3D: a deck per level, a bay per space, a car on each space that is taken. */
/** Below this width the car park is drawn compact (shorter rows, seen more from above), so a phone shows it larger. */
const COMPACT_BELOW = 640

export default function ParkingCanvas({ fields, rows, matches, selectedId, onSelect, canEdit, onEdit, onRemove, onClearFilters, sceneKey }: Props) {
  const wrapRef = useRef<HTMLDivElement>(null)
  const [compact, setCompact] = useState(false)
  useEffect(() => {
    const el = wrapRef.current
    if (!el) return
    const ro = new ResizeObserver(() => setCompact(el.clientWidth < COMPACT_BELOW))
    ro.observe(el)
    return () => ro.disconnect()
  }, [])
  const rowById = useMemo(() => new Map(rows.map((r) => [r.id, r])), [rows])
  const layout = useMemo(() => {
    const last = fields[fields.length - 1]?.key ?? ''
    const levels = parkingLevels(fields, rows).map((l) => ({
      label: l.label,
      slots: l.slots.map((r): BaySlot => ({ id: r.id, number: (r.values[last] ?? '').trim(), status: slotStatus({ saleId: r.sale?.id ?? null, allottedTo: r.allottedTo }) })),
    }))
    return { levels: levels.length, layout: computeParkingLayout(levels, (s) => { const r = rowById.get(s.id); return !!r && matches(r) }, compact) }
  }, [fields, rows, rowById, matches, compact])

  const { layout: lay } = layout
  const scene = useMemo<IsoScene>(() => ({
    empty: lay.empty,
    logicalW: lay.logicalW,
    logicalH: lay.logicalH,
    drawBase: (ctx) => drawParkingScene(ctx, lay),
    drawOverlay: (ctx, s) => drawParkingOverlay(ctx, lay, s),
    hitTest: (x, y) => hitTestParking(lay, x, y)?.slot.id ?? null,
    nav: lay.nav,
    navPos: lay.navPos,
    box: (id) => { const b = lay.bayById.get(id); return b ? bayBox(b) : null },
  }), [lay])

  const statusOf = (r: ParkingRow) => slotStatus({ saleId: r.sale?.id ?? null, allottedTo: r.allottedTo })
  const heldBy = (r: ParkingRow) => (r.sale ? `${r.sale.saleNumber} · ${r.sale.unitNumber}${r.sale.buyer ? ` · ${r.sale.buyer}` : ''}` : r.allottedTo || '')
  const selected = selectedId ? rowById.get(selectedId) : undefined

  return (
    <div ref={wrapRef}>
      <IsoStage
        scene={scene}
        sceneKey={`${sceneKey}|${compact}`}
        selectedId={selectedId}
        onSelect={(id) => onSelect(id)}
        title="Car park"
        meta={<>{plural(layout.levels, 'level')} · {plural(rows.length, 'space')}</>}
        ariaLabel="Interactive car park. Use the arrow keys to move between parking spaces and Enter to open one. Plus and minus zoom."
        announce={(id) => {
          const r = rowById.get(id)
          return r ? `${slotLabel(fields, r.values, r.type)}, ${PARKING_STATUS[statusOf(r)].label}${heldBy(r) ? `, ${heldBy(r)}` : ''}. Press Enter to open.` : ''
        }}
        tooltip={(id) => {
          const r = rowById.get(id)
          if (!r) return null
          const status = statusOf(r)
          return {
            style: parkingTint(status),
            body: (
              <>
                <div className="bv-tooltip-unit">{slotLabel(fields, r.values)}</div>
                {r.type && <div className="bv-tooltip-line">{r.type}</div>}
                <div className="bv-tooltip-muted">{PARKING_STATUS[status].label}{heldBy(r) ? ` · ${heldBy(r)}` : ''}</div>
                <div className="bv-tooltip-hint">Click to view details</div>
              </>
            ),
          }
        }}
        empty={rows.length === 0 ? (
          <div className="bv-empty-title">No parking spaces yet</div>
        ) : (
          <>
            <div className="bv-empty-title">No spaces match this filter</div>
            <Button size="sm" onClick={onClearFilters}>Show all spaces</Button>
          </>
        )}
        legend={
          <div className="bv-legend">
            {Object.entries(PARKING_STATUS).map(([status, s]) => (
              <div key={status} className="bv-legend-item">
                <span className="bv-swatch" style={parkingTint(status)} />
                <span>{s.label}</span>
              </div>
            ))}
            <span className="bv-legend-note">A car on a space means it is taken</span>
          </div>
        }
      />

      {selected && (
        <div className="panel pk-panel" aria-label="Parking space details">
          <div className="pk-panel-head">
            <div className="pk-panel-title">{slotLabel(fields, selected.values)}</div>
            <StatusBadge kind="parking" status={statusOf(selected)} />
            <button type="button" className="bv-panel-close ml-auto" onClick={() => onSelect(null)} aria-label="Close parking space details"><X aria-hidden="true" /></button>
          </div>
          <div className="kv-list">
            {fields.map((f) => (
              <div key={f.key} className="kv-row"><span className="kv-label">{f.name}</span><span className="kv-value">{selected.values[f.key] || '—'}</span></div>
            ))}
            <div className="kv-row"><span className="kv-label">Type</span><span className="kv-value">{selected.type || '—'}</span></div>
            <div className="kv-row">
              <span className="kv-label">Held by</span>
              <span className="kv-value">{selected.sale ? <Link href={`/sales/${selected.sale.id}`}>{heldBy(selected)}</Link> : selected.allottedTo || '—'}</span>
            </div>
            <div className="kv-row"><span className="kv-label">Registered</span><span className="kv-value">{selected.registered ? 'Yes' : 'No'}</span></div>
          </div>
          {canEdit && (
            <div className="flex gap-2 justify-end mt-3">
              <Button size="sm" onClick={() => onEdit(selected)}>Edit</Button>
              <Button size="sm" variant="ghost" className="text-danger" disabled={!!selected.sale} title={selected.sale ? 'Sold, so it cannot be removed' : undefined} onClick={() => onRemove(selected)}>Remove</Button>
            </div>
          )}
        </div>
      )}
    </div>
  )
}
