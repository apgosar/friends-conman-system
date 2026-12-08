'use client'

import { Download, Share2 } from 'lucide-react'
import { useState } from 'react'
import { Button, type ButtonSize, useToast, WhatsAppLogo } from '@/components/ui'
import { downloadFromApi, errorMessage, fetchJson, jsonRequest, shareFileFromApi } from '@/lib/client/api'

interface PortalShareButtonsProps {
  saleId: string
  kind: 'LEDGER' | 'DEMAND' | 'RECEIPT'
  targetId?: string
  pdfUrl: string
  fallbackFilename: string
  shareTitle: string
  shareText: string
  size?: ButtonSize
}

/**
 * A PDF of the buyer's (statement of account, demand letter, receipt): download it, have it sent to their own WhatsApp
 * number, or share it with someone else. The labels are the same wherever the buttons appear.
 */
export default function PortalShareButtons({
  saleId,
  kind,
  targetId,
  pdfUrl,
  fallbackFilename,
  shareTitle,
  shareText,
  size = 'sm',
}: PortalShareButtonsProps) {
  const toast = useToast()
  const [downloading, setDownloading] = useState(false)
  const [sendingWa, setSendingWa] = useState(false)
  const [sharing, setSharing] = useState(false)

  const downloadUrl = pdfUrl.includes('?') ? `${pdfUrl}&download=1` : `${pdfUrl}?download=1`

  const handleDownload = async () => {
    setDownloading(true)
    try {
      await downloadFromApi(downloadUrl, {}, fallbackFilename)
    } catch (err) {
      toast.error(errorMessage(err))
    } finally {
      setDownloading(false)
    }
  }

  const handleSendToMyWhatsApp = async () => {
    setSendingWa(true)
    try {
      const res = await fetchJson<{ data: { simulated: boolean } }>(
        `/api/portal/sales/${saleId}/share-whatsapp`,
        jsonRequest('POST', { kind, targetId }),
      )
      if (res.data.simulated) {
        toast.info('Simulated WhatsApp delivery (WhatsApp is not configured on this server)')
      } else {
        toast.success('Sent to your WhatsApp number')
      }
    } catch (err) {
      toast.error(errorMessage(err))
    } finally {
      setSendingWa(false)
    }
  }

  const handleForwardShare = async () => {
    setSharing(true)
    try {
      const outcome = await shareFileFromApi(downloadUrl, fallbackFilename, shareTitle, shareText)
      if (outcome === 'fallback') {
        toast.info('PDF downloaded — attach it in the opened WhatsApp window to forward')
      }
    } catch (err) {
      toast.error(errorMessage(err))
    } finally {
      setSharing(false)
    }
  }

  return (
    <div className="row wrap share-buttons">
      <Button size={size} onClick={handleDownload} loading={downloading} title="Download the PDF" aria-label="Download the PDF" className="share-button-minor">
        <Download aria-hidden="true" /> <span className="share-button-text">Download</span>
      </Button>
      <Button
        size={size}
        variant="primary"
        onClick={handleSendToMyWhatsApp}
        loading={sendingWa}
        title="Send the PDF to your registered WhatsApp number"
      >
        <WhatsAppLogo /> WhatsApp me
      </Button>
      <Button
        size={size}
        onClick={handleForwardShare}
        loading={sharing}
        title="Share the PDF with someone else (CA, bank, family)"
        aria-label="Share the PDF with someone else"
        className="share-button-minor"
      >
        <Share2 aria-hidden="true" /> <span className="share-button-text">Share</span>
      </Button>
    </div>
  )
}
