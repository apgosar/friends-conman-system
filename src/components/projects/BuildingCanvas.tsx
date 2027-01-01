'use client'

import { User } from 'lucide-react'
import { useMemo, type Ref } from 'react'
import { ON_HOLD_STATUS, UNIT_COLOR_LEGEND, unitStatusLabel } from '@/lib/status'
import { categoryLabel } from '@/lib/building-structure'
import { useTheme } from '@/lib/client/theme'
import { statusName, tint, type UnitData, type WingData } from './building-model'
import { TW, computeLayout, drawOverlay, drawScene, hitTest } from './building-draw'
import IsoStage, { type IsoScene } from './IsoStage'
import { Button } from '@/components/ui'

function ShapeIcon({ kind }: { kind: 'FLAT' | 'SHOP' | 'OFFICE' }) {
  const c = 'currentColor'
  return (
    <svg className="bv-shape" width="30" height="24" viewBox="0 0 30 24" aria-hidden="true">
      {kind === 'FLAT' && (
        <>
          <polygon points="15,3 28,9 15,15 2,9" fill={c} fillOpacity="0.85" />
          <polygon points="2,9 15,15 15,22 2,16" fill={c} fillOpacity="0.35" />
          <polygon points="28,9 15,15 15,22 28,16" fill={c} fillOpacity="0.55" />
        </>
      )}
      {kind === 'SHOP' && (
        <>
          <polygon points="15,7 28,13 15,19 2,13" fill={c} fillOpacity="0.85" />
          <polygon points="2,13 15,19 15,22 2,16" fill={c} fillOpacity="0.35" />
          <polygon points="28,13 15,19 15,22 28,16" fill={c} fillOpacity="0.55" />
          <polygon points="2,13 8,16 8,18 2,15" fill="var(--text-primary)" />
          <polygon points="14,19 20,16 20,18 14,21" fill="var(--text-primary)" />
        </>
      )}
      {kind === 'OFFICE' && (
        <>
          <polygon points="15,10 28,16 15,22 2,16" fill={c} fillOpacity="0.85" />
          <polygon points="2,16 15,22 15,24 2,18" fill={c} fillOpacity="0.35" />
          <polygon points="28,16 15,22 15,24 28,18" fill={c} fillOpacity="0.55" />
          <polygon points="15,6 23,10 15,14 7,10" fill="var(--text-primary)" fillOpacity="0.9" />
          <polygon points="7,10 15,14 15,16 7,12" fill={c} fillOpacity="0.5" />
          <polygon points="23,10 15,14 15,16 23,12" fill={c} fillOpacity="0.7" />
          <polygon points="15,3 19,5 15,7 11,5" fill="var(--text-primary)" />
          <line x1="15" y1="3" x2="15" y2="0.5" stroke="var(--text-primary)" strokeWidth="1" />
        </>
      )}
    </svg>
  )
}

/** Placeholder with the same look as the building, shown while the data loads. */
export function BuildingSkeleton() {
  return (
    <div className="bv-skeleton" aria-busy="true" aria-label="Loading building">
      <div className="bv-skel bv-skel-title" />
      {[0, 1, 2, 3].map((r) => (
        <div key={r} className="bv-skel-row">
          {[0, 1, 2, 3, 4].map((c) => (
            <div key={c} className="bv-skel bv-skel-tile" style={{ animationDelay: `${(r + c) * 90}ms` }} />
          ))}
        </div>
      ))}
    </div>
  )
}

interface Props {
  wing: WingData
  title: string
  filterStatus: string
  filterType: string
  selectedUnitId: string | null
  /** May open Building Setup (an App Developer) */
  canSetUp: boolean
  onSelect: (unit: UnitData) => void
  onClearFilters: () => void
  outerRef: Ref<HTMLDivElement>
}

export default function BuildingCanvas({ wing, title, filterStatus, filterType, selectedUnitId, canSetUp, onSelect, onClearFilters, outerRef }: Props) {
  const theme = useTheme()
  const layout = useMemo(() => computeLayout(wing, filterStatus, filterType, theme), [wing, filterStatus, filterType, theme])
  const scene = useMemo<IsoScene>(() => ({
    empty: layout.empty,
    logicalW: layout.logicalW,
    logicalH: layout.logicalH,
    drawBase: (ctx) => drawScene(ctx, layout, theme),
    drawOverlay: (ctx, s) => drawOverlay(ctx, layout, s, theme),
    hitTest: (x, y) => hitTest(layout, x, y)?.unit.id ?? null,
    nav: layout.nav.map((row) => row.map((t) => t.unit.id)),
    navPos: layout.navPos,
    box: (id) => { const t = layout.tileById.get(id); return t ? { left: t.x, right: t.x + TW, top: t.y - 34, bottom: t.y + 62 } : null },
  }), [layout, theme])

  const floors = wing.floors.filter((f) => f.units.length > 0).length
  const unitCount = wing.floors.reduce((s, f) => s + f.units.length, 0)
  const unitOf = (id: string) => layout.tileById.get(id)

  return (
    <IsoStage
      outerRef={outerRef}
      scene={scene}
      sceneKey={`${filterStatus}|${filterType}`}
      selectedId={selectedUnitId}
      onSelect={(id) => { const t = unitOf(id); if (t) onSelect(t.unit) }}
      title={title}
      meta={<>{floors} floors · {unitCount} units</>}
      ariaLabel="Interactive building view. Use the arrow keys to move between units and Enter to open one. Plus and minus zoom."
      announce={(id) => {
        const t = unitOf(id)
        return t ? `${t.unit.unitNumber}, ${categoryLabel(t.unit.category)} ${t.unit.configuration}, ${unitStatusLabel(t.unit.status)}, floor ${t.floorNumber === 0 ? 'ground' : t.floorNumber}. Press Enter to open.` : ''
      }}
      tooltip={(id) => {
        const u = unitOf(id)?.unit
        if (!u) return null
        return {
          style: tint(u.status, theme),
          body: (
            <>
              <div className="bv-tooltip-unit">{u.unitNumber}</div>
              <div className="bv-tooltip-line">{u.configuration} · {u.carpetAreaSqft} sqft</div>
              <div className="bv-tooltip-muted">
                {u.buyerName || u.bookedByName ? <><User /> {u.buyerName ?? u.bookedByName}</> : statusName(u.status)}
              </div>
              {u.openInquiries > 0 && (
                <div className="bv-tooltip-inquiry">{u.openInquiries} open inquir{u.openInquiries === 1 ? 'y' : 'ies'}{u.quoteExpiring ? ' · quote expiring' : ''}</div>
              )}
              <div className="bv-tooltip-hint">Click to view details</div>
            </>
          ),
        }
      }}
      empty={unitCount === 0 ? (
        <div className="bv-empty-title">This wing has no units yet. {canSetUp ? 'Add them in Building Setup.' : 'Ask an App Developer to add them.'}</div>
      ) : (
        <>
          <div className="bv-empty-title">No units match the current filters</div>
          <Button size="sm" onClick={onClearFilters}>Show all units</Button>
        </>
      )}
      legend={
        <>
          <div className="bv-legend">
            {UNIT_COLOR_LEGEND.filter((group) => !group.statuses.includes(ON_HOLD_STATUS) || wing.floors.some((f) => f.units.some((u) => u.status === ON_HOLD_STATUS))).map((group) => (
              <div key={group.label} className="bv-legend-item">
                <span className="bv-swatch" style={tint(group.statuses[0], theme)} />
                <span>{group.label}</span>
              </div>
            ))}
          </div>
          <div className="bv-legend bv-legend-shapes">
            <span className="bv-legend-note">Shape shows the kind of unit, colour shows its status:</span>
            {([['FLAT', 'Flat'], ['SHOP', 'Shop'], ['OFFICE', 'Office']] as const).map(([kind, label]) => (
              <div key={kind} className="bv-legend-item"><ShapeIcon kind={kind} /><span>{label}</span></div>
            ))}
            <span className="bv-legend-note flex items-center gap-2">
              <span className="bv-dot bv-dot-inquiry">2</span> open inquiries
              <span className="bv-dot bv-dot-expiring ml-2">!</span> quote expiring
            </span>
          </div>
        </>
      }
    />
  )
}
