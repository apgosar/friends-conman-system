'use client'

import { Upload } from 'lucide-react'
import { useRouter } from 'next/navigation'
import { useRef, useState } from 'react'
import { Alert, Button, Card, CardHeader, TextField, useConfirm, useToast } from '@/components/ui'
import { errorMessage, fetchJson, jsonRequest } from '@/lib/client/api'
import { FLOOR_PLAN_ACCEPT } from '@/lib/floor-plan'

interface ElevationPanelProps {
  projectId: string
  initialUrl: string | null
  initialPlinthPercent: number
  initialRoofPercent: number
}

export default function ElevationPanel({
  projectId,
  initialUrl,
  initialPlinthPercent,
  initialRoofPercent,
}: ElevationPanelProps) {
  const router = useRouter()
  const toast = useToast()
  const confirm = useConfirm()
  const inputRef = useRef<HTMLInputElement>(null)

  const [imageUrl, setImageUrl] = useState(initialUrl)
  const [plinthPct, setPlinthPct] = useState(String(initialPlinthPercent))
  const [roofPct, setRoofPct] = useState(String(initialRoofPercent))
  const [uploading, setUploading] = useState(false)
  const [saving, setSaving] = useState(false)

  const upload = async (file: File | undefined) => {
    if (!file) return
    setUploading(true)
    try {
      const body = new FormData()
      body.append('file', file)
      const res = await fetchJson<{ data: { elevationImageUrl: string } }>(`/api/projects/${projectId}/elevation`, {
        method: 'POST',
        body,
      })
      setImageUrl(res.data.elevationImageUrl)
      toast.success('Proposed building image uploaded')
      router.refresh()
    } catch (err) {
      toast.error(errorMessage(err))
    } finally {
      setUploading(false)
      if (inputRef.current) inputRef.current.value = ''
    }
  }

  const saveCalibration = async (e: React.FormEvent) => {
    e.preventDefault()
    setSaving(true)
    try {
      await fetchJson(
        `/api/projects/${projectId}/elevation`,
        jsonRequest('PUT', {
          elevationPlinthPercent: Number(plinthPct),
          elevationRoofPercent: Number(roofPct),
        }),
      )
      toast.success('Building alignment saved')
      router.refresh()
    } catch (err) {
      toast.error(errorMessage(err))
    } finally {
      setSaving(false)
    }
  }

  const remove = async () => {
    const ok = await confirm({
      title: 'Remove proposed building image?',
      message: 'The Customer Portal will show only the 3D isometric tower until another image is uploaded.',
      confirmLabel: 'Remove',
      danger: true,
    })
    if (!ok) return
    setUploading(true)
    try {
      await fetchJson(`/api/projects/${projectId}/elevation`, { method: 'DELETE' })
      setImageUrl(null)
      toast.success('Proposed building image removed')
      router.refresh()
    } catch (err) {
      toast.error(errorMessage(err))
    } finally {
      setUploading(false)
    }
  }

  const roofNum = Math.min(80, Math.max(2, Number(roofPct) || 10))
  const plinthNum = Math.min(98, Math.max(roofNum + 10, Number(plinthPct) || 85))

  return (
    <Card>
      <CardHeader
        title="Proposed Building Render (Customer Portal)"
        actions={
          <div className="row">
            <Button size="sm" loading={uploading} onClick={() => inputRef.current?.click()}>
              <Upload aria-hidden="true" /> {imageUrl ? 'Replace image' : 'Upload image'}
            </Button>
            {imageUrl && (
              <Button size="sm" variant="ghost" className="text-danger" disabled={uploading} onClick={remove}>
                Remove
              </Button>
            )}
          </div>
        }
      />

      <input
        ref={inputRef}
        type="file"
        hidden
        accept={FLOOR_PLAN_ACCEPT}
        onChange={(e) => upload(e.target.files?.[0])}
      />

      <p className="text-sm text-muted mb-4">
        Upload a 2D front elevation or architectural render of the proposed building (PNG, JPG or WebP, up to 5 MB).
        In the Customer Portal, completed floors appear in full colour while pending upper floors appear as an architectural blueprint overlay.
      </p>

      {!imageUrl ? (
        <Alert variant="info">
          No proposed building image uploaded yet. Buyers currently see the 3D Isometric Tower view; upload an image here to unlock the 2D Proposed Building view as well.
        </Alert>
      ) : (
        <form onSubmit={saveCalibration} className="stack">
          <div className="portal-calib-box">
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src={imageUrl} alt="Proposed building elevation" className="portal-calib-img" />
            <div className="portal-calib-line portal-calib-roof" style={{ top: `${roofNum}%` }}>
              <span className="portal-calib-tag">Top Roofline ({roofNum}%)</span>
            </div>
            <div className="portal-calib-line portal-calib-plinth" style={{ top: `${plinthNum}%` }}>
              <span className="portal-calib-tag">Plinth / Ground ({plinthNum}%)</span>
            </div>
          </div>

          <div className="grid grid-2 gap-4">
            <TextField
              label="Top roofline (% from top)"
              type="number"
              min="2"
              max="80"
              step="1"
              value={roofPct}
              hint="Move until the line sits at the top slab / terrace of the tower"
              onChange={(e) => setRoofPct(e.target.value)}
            />
            <TextField
              label="Plinth / ground (% from top)"
              type="number"
              min="20"
              max="98"
              step="1"
              value={plinthPct}
              hint="Move until the line sits where the first residential/commercial floor begins"
              onChange={(e) => setPlinthPct(e.target.value)}
            />
          </div>

          <div>
            <Button type="submit" variant="primary" loading={saving}>
              Save alignment
            </Button>
          </div>
        </form>
      )}
    </Card>
  )
}
