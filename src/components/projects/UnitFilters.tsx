'use client'

import type { CSSProperties, ReactNode } from 'react'
import { Button, cn } from '@/components/ui'
import { wingTitle } from '@/lib/building-structure'
import { useTheme } from '@/lib/client/theme'
import { ON_HOLD_STATUS, unitStatusLabel } from '@/lib/status'
import { FILTER_STATUSES, getStatusColor, type WingData } from './building-model'

export interface FilterState { status: string; type: string }

interface Props {
  wings: WingData[]
  singleWing: boolean // the project has no wings: its blocks are named without one
  selectedWingIdx: number
  onSelectWing: (idx: number) => void
  types: string[]
  filters: FilterState
  onStatus: (status: string) => void
  onType: (type: string) => void
  typeCount: (type: string) => number
  statusCount: (status: string) => number
  actions?: ReactNode // after the wing tabs, on their row (the Parking button)
}

const Count = ({ n }: { n: number }) => <span className="bv-chip-count">{n}</span>

/** Wing tabs plus the unit-type and status filters above the building. Counts say how many units each choice would show. */
export default function UnitFilters({ wings, singleWing, selectedWingIdx, onSelectWing, types, filters, onStatus, onType, typeCount, statusCount, actions }: Props) {
  const theme = useTheme()
  const available = getStatusColor('AVAILABLE', theme)
  const statusStyle = (status: string): CSSProperties => {
    const c = getStatusColor(status, theme)
    return { '--chip-bg': c.top, '--chip-border': c.stroke } as CSSProperties
  }
  const typeChip = (type: string, label: string) => (
    <button key={type} type="button" className={cn('bv-chip', filters.type === type && 'is-active')} aria-pressed={filters.type === type} onClick={() => onType(type)}>
      {label}<Count n={typeCount(type)} />
    </button>
  )
  const statusChip = (status: string, label: string) => (
    <button key={status} type="button" className={cn('bv-chip', filters.status === status && 'is-active')} aria-pressed={filters.status === status} onClick={() => onStatus(status)}>
      {label}<Count n={statusCount(status)} />
    </button>
  )

  return (
    <div className="bv-toolbar">
      {(wings.length > 1 || actions) && (
        <div className="bv-wings">
          {wings.length > 1 && (
            <div className="bv-wings" role="group" aria-label="Wing">
              {wings.map((wing, idx) => (
                <Button key={wing.id} variant={idx === selectedWingIdx ? 'primary' : 'secondary'} aria-pressed={idx === selectedWingIdx} onClick={() => onSelectWing(idx)}>
                  {wingTitle(singleWing, wing.name)}
                </Button>
              ))}
            </div>
          )}
          {actions}
        </div>
      )}

      <div className="bv-filters">
        <div className="bv-chips" role="group" aria-label="Unit type">
          {typeChip('ALL', 'All Types')}
          {types.map((t) => typeChip(t, t))}
        </div>

        <div className="bv-chips" role="group" aria-label="Status">
          {statusChip('ALL', 'All Status')}
          <button
            type="button"
            className={cn('bv-chip', filters.status === 'UNSOLD' && 'is-active')}
            aria-pressed={filters.status === 'UNSOLD'}
            title="Show only Available and Inquiry Received units; everything else is dimmed"
            style={{ '--chip-bg': available.top, '--chip-border': available.stroke, '--chip-ink': available.ink, '--chip-active-ink': 'var(--bv-on-available)' } as CSSProperties}
            onClick={() => onStatus('UNSOLD')}
          >
            Available<Count n={statusCount('UNSOLD')} />
          </button>
          {FILTER_STATUSES.filter((status) => status !== ON_HOLD_STATUS || filters.status === status || statusCount(status) > 0).map((status) => (
            <button
              key={status}
              type="button"
              className={cn('bv-chip', filters.status === status && 'is-active', filters.status !== 'ALL' && filters.status !== status && 'is-dim')}
              aria-pressed={filters.status === status}
              style={statusStyle(status)}
              onClick={() => onStatus(status)}
            >
              {unitStatusLabel(status)}<Count n={statusCount(status)} />
            </button>
          ))}
        </div>
      </div>
    </div>
  )
}
