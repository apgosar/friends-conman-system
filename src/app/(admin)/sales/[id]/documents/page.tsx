'use client'

import { Star } from 'lucide-react'
import { useState, useEffect, useCallback, use } from 'react'
import TopNav from '@/components/layout/TopNav'
import { Alert, BackLink, Badge, Button, ButtonLink, Card, CardHeader, EmptyState, Modal, PageHeader, Spinner, StatusBadge, Table, Td, useConfirm, useToast } from '@/components/ui'
import { useSession } from 'next-auth/react'
import { can, canAccessPath } from '@/lib/authz'
import { useAgreementPayments } from '@/components/sales/AgreementPayments'
import AgreementPartnerPicker, { type PartnerChoice } from '@/components/sales/AgreementPartnerPicker'
import { checkAgreementPartners, namesPartners } from '@/lib/companies'
import { errorMessage, fetchJson, jsonRequest } from '@/lib/client/api'
import { formatDate } from '@/lib/format'
import { POSSESSION_NOT_READY, possessionReady } from '@/lib/status'
import { templateLabel } from '@/lib/template-constants'
import { latestDocuments } from '@/lib/documents/file-name'

export default function SaleDocumentsPage(props: { params: Promise<{ id: string }> }) {
  const { id } = use(props.params)
  const toast = useToast()
  const confirm = useConfirm()

  const [sale, setSale] = useState<any>(null)
  const [documents, setDocuments] = useState<any[]>([])
  const [loading, setLoading] = useState(true)
  const [loadError, setLoadError] = useState('')
  const [generating, setGenerating] = useState<string | null>(null)
  const [partnerAsk, setPartnerAsk] = useState<{ type: string; ids: string[]; error: string } | null>(null)

  const fetchDocuments = useCallback(async () => {
    try {
      const data = await fetchJson(`/api/sales/${id}`)
      setSale(data.data)
      setDocuments(data.data.documents || [])
      setLoadError('')
    } catch (err) {
      setLoadError(errorMessage(err))
    } finally {
      setLoading(false)
    }
  }, [id])

  useEffect(() => { fetchDocuments() }, [fetchDocuments])

  const partners: PartnerChoice[] = sale?.project?.company?.partners ?? []
  const { data: session } = useSession()
  const canGenerate = can(session?.user?.role, 'admin')
  const payments = useAgreementPayments({ saleId: id, schedules: sale?.paymentSchedules ?? [], active: !!sale && sale.status !== 'CANCELLED' && canGenerate, onRecorded: fetchDocuments })

  const generate = async (type: string, partnerIds?: string[]) => {
    setGenerating(type)
    try {
      const json = await fetchJson('/api/documents/generate', jsonRequest('POST', { saleId: id, type, ...(partnerIds ? { partnerIds } : {}) }))
      if (Array.isArray(json.data)) {
        // The possession documents come back together: download them as one .zip
        const made = json.data as { id: string }[]
        toast.success(`${made.length} possession document${made.length === 1 ? '' : 's'} generated`)
        window.location.assign(`/api/sales/${id}/documents/zip?ids=${made.map((d) => d.id).join(',')}`)
      } else {
        toast.success('Document generated')
      }
      fetchDocuments()
    } catch (err) {
      toast.error(errorMessage(err))
    } finally {
      setGenerating(null)
    }
  }

  // A sale agreement names some of the company's partners (any number): ask which, unless there is only one, and warn when there are none
  const handleGenerate = (type: string) => (namesPartners(type) ? payments.beforeAgreement(() => askPartners(type)) : generate(type))
  const askPartners = (type: string) => {
    if (partners.length !== 1) {
      const last = (documents.find((d) => d.type === type)?.partnerIds ?? []).filter((pid: string) => partners.some((p) => p.id === pid)) // the partners of the last agreement
      setPartnerAsk({ type, ids: last.length > 0 ? last : partners.map((p) => p.id), error: '' })
      return
    }
    return generate(type, partners.map((p) => p.id))
  }

  const confirmPartners = async () => {
    if (!partnerAsk) return
    const problem = checkAgreementPartners(partners.map((p) => p.id), partnerAsk.ids)
    if (problem) { setPartnerAsk({ ...partnerAsk, error: problem }); return }
    const { type, ids } = partnerAsk
    setPartnerAsk(null)
    await generate(type, ids)
  }

  const handleDeleteDocument = async (docId: string) => {
    const ok = await confirm({ title: 'Delete this document?', message: 'This cannot be undone.', confirmLabel: 'Delete document', danger: true })
    if (!ok) return
    try {
      await fetchJson(`/api/documents/${docId}`, { method: 'DELETE' })
      toast.success('Document deleted')
      fetchDocuments()
    } catch (err) {
      toast.error(errorMessage(err))
    }
  }

  // Documents are ordered by createdAt desc, so the first occurrence per type (per name for possession documents) is the latest
  const latestIds = new Set(latestDocuments(documents).map((doc) => doc.id))

  if (loading) {
    return (
      <>
        <TopNav title="Documents" subtitle="Manage sale documents" />
        <div className="admin-content"><div className="flex items-center justify-center gap-3 text-muted py-10"><Spinner /> Loading…</div></div>
      </>
    )
  }
  if (!sale) {
    return (
      <>
        <TopNav title="Documents" subtitle="Manage sale documents" />
        <div className="admin-content"><Alert variant="danger">{loadError || 'This sale could not be found'}</Alert></div>
      </>
    )
  }

  const generateButton = (type: string, label: string, variant: 'primary' | 'secondary' = 'secondary') => (
    <Button variant={variant} loading={generating === type} disabled={!!generating} onClick={() => handleGenerate(type)}>{label}</Button>
  )

  return (
    <>
      <TopNav title={`Documents: ${sale.saleNumber}`} subtitle={`Manage documents for ${sale.unit.unitNumber}`} />
      <div className="admin-content">
        <PageHeader
          subtitle={canGenerate ? 'Generate and download agreements, letters and receipts' : 'View and download agreements, letters and receipts'}
          actions={<BackLink href={`/sales/${id}`}>Back to Sale</BackLink>}
        />

        <div className="grid grid-side gap-6">
          <Card>
            <CardHeader title="Generate Documents" actions={<Badge variant={sale.saleType === 'FRESH' ? 'primary' : 'orange'}>{sale.saleType} SALE</Badge>} />
            {sale.status === 'CANCELLED' ? <Alert variant="info">This sale is closed, so no new documents are made for it. The ones it has stay on record.</Alert> : !canGenerate ? <Alert variant="info">Only an administrator can generate documents. Ask one to make what you need: it is then listed on this page.</Alert> : <>
            <div className="flex dir-col gap-3">
              {payments.notice}
              {sale.saleType === 'FRESH' && generateButton('SALE_AGREEMENT', 'Generate Sale Agreement (DOCX)', 'primary')}
              {sale.saleType === 'REDEVELOPMENT' && generateButton('PAAA', 'Generate PAAA (DOCX)')}
              {generateButton('ALLOTMENT_LETTER', 'Generate Allotment Letter (DOCX)')}
              {generateButton('DEMAND_LETTER', 'Generate Demand Letter (PDF)')}
              {generateButton('RECEIPT', 'Generate Receipt (PDF)')}
            </div>
            <div className="mt-4 py-4 border-top flex dir-col gap-2">
              <Button variant="primary" loading={generating === 'POSSESSION_LETTER'} disabled={!!generating || !possessionReady(sale.status)} onClick={() => handleGenerate('POSSESSION_LETTER')}>
                Generate possession documents
              </Button>
              <p className="m-0 text-sm text-muted">
                {possessionReady(sale.status)
                  ? 'Makes every active possession document of the project (handover letter, NOCs...) and downloads them as one .zip'
                  : POSSESSION_NOT_READY}
              </p>
            </div>
            <p className="mt-4 text-sm text-muted">Upload the matching template under the project&apos;s Templates before generating.</p>
            </>}
          </Card>

          <Card>
            <CardHeader title="Generated Documents" />
            {documents.length === 0 ? (
              <EmptyState>No documents generated yet</EmptyState>
            ) : (
              <Table flush stack>
                <thead><tr><th>Type</th><th>Status</th><th>Generated</th><th>Link</th>{canGenerate && <th></th>}</tr></thead>
                <tbody>
                  {documents.map((doc) => (
                    <tr key={doc.id}>
                      <Td label="Type">
                        <div className="flex items-center wrap gap-2">
                          <Badge variant="info">{templateLabel(doc.type, doc.template?.name ?? '')}</Badge>
                          {latestIds.has(doc.id) && <Badge variant="success"><Star /> Latest</Badge>}
                        </div>
                      </Td>
                      <Td label="Status"><StatusBadge kind="document" status={doc.status} /></Td>
                      <Td label="Generated" className="text-muted">{formatDate(doc.createdAt)}</Td>
                      <Td label="Link">
                        {doc.fileUrl && (
                          <div className="flex gap-2">
                            {canAccessPath(session?.user?.role, '/documents/preview') && <ButtonLink href={`/documents/preview?url=${encodeURIComponent(doc.fileUrl)}`} variant="primary" size="sm" target="_blank">Preview</ButtonLink>}
                            <a href={`${doc.fileUrl}?download=1`} download className="btn btn-ghost btn-sm">Download</a>
                          </div>
                        )}
                      </Td>
                      {canGenerate && <Td label=""><Button variant="danger" size="sm" onClick={() => handleDeleteDocument(doc.id)}>Delete</Button></Td>}
                    </tr>
                  ))}
                </tbody>
              </Table>
            )}
          </Card>
        </div>
      </div>

      {payments.dialogs}
      {partnerAsk && (
        <Modal
          title={partnerAsk.type === 'PAAA' ? 'Generate PAAA' : 'Generate Sale Agreement'}
          subtitle={partners.length > 0 ? 'Choose the partners to name in it' : 'Check the partners before you generate it'}
          onClose={() => setPartnerAsk(null)}
          footer={
            <>
              <Button onClick={() => setPartnerAsk(null)}>Cancel</Button>
              <Button variant="primary" onClick={confirmPartners}>Generate</Button>
            </>
          }
        >
          <AgreementPartnerPicker partners={partners} value={partnerAsk.ids} error={partnerAsk.error} onChange={(ids) => setPartnerAsk({ ...partnerAsk, ids, error: '' })} />
        </Modal>
      )}
    </>
  )
}
