'use client'

import { Copy, Phone } from 'lucide-react'
import { useState } from 'react'
import { Alert, Button, ButtonLink, Modal, useToast, WhatsAppLogo } from '@/components/ui'
import type { BankDetails } from '@/lib/bank-details'
import { formatCurrency } from '@/lib/format'
import { whatsappLink } from '@/lib/phone'
import type { PortalDashboardProps } from './PortalDashboard'

/**
 * How to pay: the exact amount (with paise, so a stage is not left a few paise short), the project's bank account and the
 * reference to quote, each with a copy button. It takes no payment: the buyer transfers from their own bank and tells the office.
 */
export default function HowToPay({ sale, amount }: { sale: PortalDashboardProps['sale']; amount: number }) {
  const [open, setOpen] = useState(false)
  const { bank, contacts, name } = sale.project
  const reference = `${sale.unit.unitNumber} ${sale.saleNumber}`
  const main = contacts[0]
  const paidText = `Hello, I have paid ${formatCurrency(amount)} for Flat ${sale.unit.unitNumber}, ${name} (booking ${sale.saleNumber}). Bank reference (UTR): `
  const askText = `Hello, please tell me how to pay ${formatCurrency(amount)} for Flat ${sale.unit.unitNumber}, ${name} (booking ${sale.saleNumber}).`

  return (
    <>
      <Button variant="primary" onClick={() => setOpen(true)}>How to pay</Button>
      {open && (
        <Modal
          title="How to pay"
          onClose={() => setOpen(false)}
          footer={main ? (
            <>
              <ButtonLink href={main.tel} aria-label={`Call the office on ${main.label}`}><Phone aria-hidden="true" /> Call office</ButtonLink>
              <ButtonLink href={whatsappLink(main.digits, bank ? paidText : askText)} target="_blank" rel="noreferrer">
                <WhatsAppLogo /> {bank ? 'I have paid' : 'Ask on WhatsApp'}
              </ButtonLink>
            </>
          ) : undefined}
        >
          {bank ? (
            <div className="stack">
              <p>Transfer the amount from your bank by NEFT, RTGS or IMPS, then tell the office with <strong>I have paid</strong>. Your receipt comes here once the office records it</p>
              <div className="kv-list">
                <CopyRow label="Amount" value={formatCurrency(amount)} copy={amount.toFixed(2)} />
                <CopyRow label="Account name" value={bank.bankAccountName} />
                <CopyRow label="Account number" value={bank.bankAccountNumber} />
                <CopyRow label="IFSC" value={bank.bankIfsc} />
                <CopyRow label="Bank" value={bank.bankName} />
                <CopyRow label="Write in remarks" value={reference} />
              </div>
              <p className="text-sm text-muted">If you deduct TDS, transfer the amount left after it</p>
              <Alert variant="warning">If anyone sends you different account details, call the office before you pay</Alert>
            </div>
          ) : (
            <div className="stack">
              <p>Amount to pay: <strong>{formatCurrency(amount)}</strong></p>
              <p>The bank details are not here yet. Please ask the office{main ? '' : `, ${sale.project.companyName},`} for them</p>
            </div>
          )}
        </Modal>
      )}
    </>
  )
}

function CopyRow({ label, value, copy = value }: { label: string; value: string; copy?: string }) {
  const toast = useToast()
  const onCopy = async () => {
    try {
      await navigator.clipboard.writeText(copy)
      toast.success(`${label === 'Write in remarks' ? 'Remarks' : label} copied`)
    } catch {
      toast.error('Could not copy. Press and hold the text to copy it')
    }
  }
  return (
    <div className="portal-copy-row">
      <div className="min-w-0">
        <div className="text-sm text-muted">{label}</div>
        <div className="portal-copy-value">{value}</div>
      </div>
      <Button size="sm" onClick={onCopy} aria-label={`Copy ${label.toLowerCase()}`}><Copy aria-hidden="true" /> Copy</Button>
    </div>
  )
}
