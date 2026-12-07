'use client'

import { Database } from 'lucide-react'
import { useEffect, useState } from 'react'
import { Alert, Button, Card, CardHeader, useConfirm, useToast } from '@/components/ui'
import { errorMessage, fetchJson, jsonRequest } from '@/lib/client/api'
import { formatNumber } from '@/lib/format'

interface Summary { projects: number; units: number; sales: number; payments: number; inquiries: number }

const ENDPOINT = '/api/settings/demo-data'

/** Load the demo projects. Shown only while the installation has no projects (a demo never mixes with real data). */
export default function DemoDataCard() {
  const [available, setAvailable] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const toast = useToast()
  const confirm = useConfirm()

  useEffect(() => {
    fetchJson<{ data: { available: boolean } }>(ENDPOINT)
      .then((d) => setAvailable(d.data.available))
      .catch(() => setAvailable(false)) // not a Super Admin, or not reachable: the card simply is not shown
  }, [])

  if (!available) return null

  async function load() {
    const ok = await confirm({
      title: 'Load the demo data?',
      message: 'Three sample projects are added, with their buildings, payment plans, parking, sales, payments, inquiries and starter document templates. Delete them from each project page before real work starts.',
      confirmLabel: 'Load demo data',
    })
    if (!ok) return
    setBusy(true)
    setError('')
    try {
      const d = await fetchJson<{ data: Summary }>(ENDPOINT, jsonRequest('POST', {}))
      toast.success(`Demo data loaded: ${formatNumber(d.data.projects, 0)} projects, ${formatNumber(d.data.sales, 0)} sales`)
      setAvailable(false)
    } catch (err) {
      setError(errorMessage(err))
    } finally {
      setBusy(false)
    }
  }

  return (
    <Card>
      <CardHeader title={<><Database /> Demo Data</>} />
      <p className="text-secondary mb-4">
        There are no projects yet. To show the app or try it out, load three sample projects: an early-stage single building, a
        two-wing tower with a commercial block, and a completed project with handovers. Their buyers have example.com addresses and
        communication is off on every sale, so nothing is sent to anyone.
      </p>
      <Button variant="primary" loading={busy} onClick={load}><Database /> Load Demo Data</Button>
      {error && <Alert variant="danger" className="mt-4">{error}</Alert>}
    </Card>
  )
}
