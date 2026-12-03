'use client'

import { Award, Building2, CheckCircle2, Clock } from 'lucide-react'
import { useState } from 'react'
import { Badge, Button, Card, CardHeader, EmptyState, StatusBadge, Tabs } from '@/components/ui'
import { type ConstructionProgressSummary, elevationYPercent } from '@/lib/construction-progress'
import { formatDate } from '@/lib/format'
import PortalTowerCanvas from './PortalTowerCanvas'
import type { PortalTowerFloor } from './portal-tower-draw'

interface ConstructionProgressProps {
  saleId: string
  unitNumber: string
  buyerFloorLabel: string
  wingTitle: string
  hasElevationImage: boolean
  elevationPlinthPercent: number
  elevationRoofPercent: number
  progress: ConstructionProgressSummary
  towerFloors: PortalTowerFloor[]
  buyerUnitId: string
}

type ViewMode = 'render' | 'tower'

export default function ConstructionProgress({
  saleId,
  unitNumber,
  buyerFloorLabel,
  wingTitle,
  hasElevationImage,
  elevationPlinthPercent,
  elevationRoofPercent,
  progress,
  towerFloors,
  buyerUnitId,
}: ConstructionProgressProps) {
  const [mode, setMode] = useState<ViewMode>(hasElevationImage ? 'render' : 'tower')
  // Interactive stage preview: 'live' = current real progress; 'preview-100' = full proposed building; or a milestone id
  const [previewStage, setPreviewStage] = useState<string>('live')

  const selectedMilestone = progress.timeline.find((m) => m.id === previewStage)
  const activeStructurePct = previewStage === 'preview-100'
    ? 100
    : selectedMilestone
      ? selectedMilestone.structurePercentAtStage
      : progress.structurePercent
  const activeFloors = previewStage === 'preview-100'
    ? progress.totalFloors
    : selectedMilestone
      ? selectedMilestone.constructedFloorsAtStage
      : progress.constructedFloors
  const activePlinthDone = previewStage === 'preview-100'
    ? true
    : selectedMilestone
      ? true
      : progress.plinthCompleted
  const activeLabel = previewStage === 'preview-100'
    ? 'Proposed Completed Building (100%)'
    : selectedMilestone
      ? `${selectedMilestone.name} (${activeStructurePct}%)`
      : `${progress.currentStageLabel} (${progress.structurePercent}% structure)`

  const splitY = elevationYPercent(activeStructurePct, elevationPlinthPercent, elevationRoofPercent)
  const buyerFloorPct = progress.totalFloors > 0 ? Math.min(100, Math.max(0, (progress.buyerFloor / progress.totalFloors) * 100)) : 0
  const buyerPinY = elevationYPercent(buyerFloorPct, elevationPlinthPercent, elevationRoofPercent)
  const elevationSrc = `/api/portal/sales/${saleId}/documents/elevation/project`

  return (
    <div className="stack">
      <Card>
        <CardHeader
          title="Construction Progress"
          actions={
            <div className="row wrap">
              <Badge variant={progress.buyerFloorConstructed ? 'success' : 'info'}>
                {progress.buyerFloorConstructed
                  ? `Your floor (${buyerFloorLabel}) slab completed`
                  : `Your floor (${buyerFloorLabel}) upcoming`}
              </Badge>
              <Badge variant="primary">{progress.overallPercent}% milestones completed</Badge>
            </div>
          }
        />

        {hasElevationImage && (
          <div className="mb-4">
            <Tabs<ViewMode>
              label="Construction view mode"
              active={mode}
              onChange={setMode}
              items={[
                { id: 'render', label: 'Proposed Building View' },
                { id: 'tower', label: '3D Tower View' },
              ]}
            />
          </div>
        )}

        {mode === 'render' && hasElevationImage ? (
          <div className="stack">
            <div className="portal-render-stage">
              {/* Full-colour proposed building (completed lower portion shows cleanly below splitY) */}
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img src={elevationSrc} alt="Proposed building" className="portal-render-base" />

              {/* Blueprint wireframe overlay clipped to the pending upper portion (0 .. splitY%) */}
              {activeStructurePct < 100 && (
                <div
                  className="portal-render-pending"
                  style={{ clipPath: `inset(0 0 ${Math.max(0, 100 - splitY)}% 0)` }}
                >
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img src={elevationSrc} alt="" aria-hidden="true" className="portal-render-pending-img" />
                  <div className="portal-render-grid" />
                  <span className="portal-render-pending-tag">Pending construction</span>
                </div>
              )}

              {/* Glowing construction horizon line */}
              {activeStructurePct > 0 && activeStructurePct < 100 && (
                <div className="portal-render-horizon" style={{ top: `${splitY}%` }}>
                  <span className="portal-render-horizon-badge">{activeLabel}</span>
                </div>
              )}

              {/* Buyer's own flat floor pin */}
              <div className="portal-render-home-pin" style={{ top: `${buyerPinY}%` }}>
                Your Flat · {unitNumber} (Floor {buyerFloorLabel})
              </div>
            </div>

            <div className="portal-scrubber">
              <Button
                size="xs"
                variant={previewStage === 'live' ? 'primary' : 'secondary'}
                onClick={() => setPreviewStage('live')}
              >
                Current Progress ({progress.structurePercent}%)
              </Button>
              {progress.timeline.filter((m) => m.status === 'COMPLETED').map((m) => (
                <Button
                  key={m.id}
                  size="xs"
                  variant={previewStage === m.id ? 'primary' : 'secondary'}
                  onClick={() => setPreviewStage(m.id)}
                >
                  {m.name}
                </Button>
              ))}
              <Button
                size="xs"
                variant={previewStage === 'preview-100' ? 'primary' : 'secondary'}
                onClick={() => setPreviewStage('preview-100')}
              >
                <Building2 aria-hidden="true" /> Preview Completed Building
              </Button>
            </div>
          </div>
        ) : (
          <div className="stack">
            <PortalTowerCanvas
              wingTitle={wingTitle}
              floors={towerFloors}
              buyerUnitId={buyerUnitId}
              constructedFloors={activeFloors}
              plinthCompleted={activePlinthDone}
            />

            {progress.timeline.length > 0 && (
              <div className="portal-scrubber">
                <Button
                  size="xs"
                  variant={previewStage === 'live' ? 'primary' : 'secondary'}
                  onClick={() => setPreviewStage('live')}
                >
                  Current Progress ({progress.constructedFloors} / {progress.totalFloors} floors)
                </Button>
                <Button
                  size="xs"
                  variant={previewStage === 'preview-100' ? 'primary' : 'secondary'}
                  onClick={() => setPreviewStage('preview-100')}
                >
                  <Building2 aria-hidden="true" /> Preview Full Tower
                </Button>
              </div>
            )}
          </div>
        )}
      </Card>

      <Card>
        <CardHeader
          title={`Milestone Timeline (${progress.completedCount} of ${progress.totalCount} completed)`}
          actions={
            progress.nextStageLabel ? (
              <span className="text-sm text-muted">Next milestone: {progress.nextStageLabel}</span>
            ) : undefined
          }
        />
        {progress.timeline.length === 0 ? (
          <EmptyState>Construction milestones have not been published yet</EmptyState>
        ) : (
          <div className="flex dir-col gap-3">
            {progress.timeline.map((m) => {
              const done = m.status === 'COMPLETED'
              return (
                <div key={m.id} className="detail-tile flex justify-between items-center gap-3 wrap">
                  <div className="flex items-center gap-3 wrap">
                    {done ? (
                      <CheckCircle2 className="text-success" aria-hidden="true" />
                    ) : (
                      <Clock className="text-muted" aria-hidden="true" />
                    )}
                    <div>
                      <div className="font-medium">{m.name}</div>
                      <div className="text-xs text-muted">
                        {done && m.completedDate
                          ? `Completed on ${formatDate(m.completedDate)}`
                          : m.plannedDate
                            ? `Planned: ${formatDate(m.plannedDate)}`
                            : 'Upcoming stage'}
                      </div>
                    </div>
                  </div>
                  <div className="row wrap">
                    <StatusBadge kind="milestone" status={done ? 'COMPLETED' : m.status === 'IN_PROGRESS' ? 'IN_PROGRESS' : 'PENDING'} />
                    {m.hasCertificate && (
                      <a
                        href={`/api/portal/sales/${saleId}/documents/certificate/${m.id}`}
                        target="_blank"
                        rel="noreferrer"
                        className="btn btn-secondary btn-xs"
                      >
                        <Award aria-hidden="true" /> Architect Certificate
                      </a>
                    )}
                  </div>
                </div>
              )
            })}
          </div>
        )}
      </Card>
    </div>
  )
}
