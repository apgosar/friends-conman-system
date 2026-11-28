'use client'

import { Download } from 'lucide-react'
import { useRouter } from 'next/navigation'
import { useState } from 'react'
import ChannelIcon from '@/components/comms/ChannelIcon'
import { Button, useToast } from '@/components/ui'
import { downloadFromApi, errorMessage, fetchJson, jsonRequest } from '@/lib/client/api'

interface LedgerActionsProps {
  saleId: string
  saleNumber: string
  canShare: boolean
  isCancelled: boolean
  recipientCount: number
}

interface ShareResponse {
  success: boolean
  data: {
    sent: number
    simulated: number
    failed: number
    recipients: string[]
  }
}

export default function LedgerActions({ saleId, saleNumber, canShare, isCancelled, recipientCount }: LedgerActionsProps) {
  const router = useRouter()
  const toast = useToast()
  const [downloading, setDownloading] = useState(false)
  const [sharing, setSharing] = useState(false)

  const handleDownload = async () => {
    setDownloading(true)
    try {
      await downloadFromApi(
        `/api/documents/preview/ledger?saleId=${encodeURIComponent(saleId)}&download=1`,
        {},
        `Ledger_${saleNumber}.pdf`,
      )
    } catch (err) {
      toast.error(errorMessage(err))
    } finally {
      setDownloading(false)
    }
  }

  const handleShare = async () => {
    setSharing(true)
    try {
      const res = await fetchJson<ShareResponse>(`/api/sales/${saleId}/ledger/share`, jsonRequest('POST'))
      const { sent, simulated, failed, recipients } = res.data
      const names = recipients.join(', ')
      if (sent > 0) {
        toast.success(
          failed > 0
            ? `Ledger sent on WhatsApp to ${names} (${failed} could not be sent)`
            : `Ledger sent on WhatsApp to ${names}`,
        )
      } else if (simulated > 0) {
        toast.info(`Ledger simulated for ${names} (WhatsApp is not configured)`)
      }
      router.refresh()
    } catch (err) {
      toast.error(errorMessage(err))
    } finally {
      setSharing(false)
    }
  }

  return (
    <>
      <Button onClick={handleDownload} loading={downloading}>
        <Download aria-hidden="true" /> Download PDF
      </Button>
      {canShare && !isCancelled && (
        <Button
          variant="primary"
          onClick={handleShare}
          loading={sharing}
          disabled={recipientCount === 0}
          title={recipientCount === 0 ? 'No buyer on this sale has a WhatsApp number with communication enabled' : undefined}
        >
          <ChannelIcon channel="WHATSAPP" /> Share on WhatsApp
        </Button>
      )}
    </>
  )
}
