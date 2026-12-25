'use client'

import { Copy, Phone, Upload } from 'lucide-react'
import { useState } from 'react'
import { Alert, Button, ButtonLink, Modal, useToast, WhatsAppLogo } from '@/components/ui'
import type { BankAccount } from '@/lib/bank-accounts'
import { formatCurrency } from '@/lib/format'
import { sumRupees } from '@/lib/money'
import { whatsappLink } from '@/lib/phone'
import type { PortalHomeSummary } from '@/lib/portal/home-summary'
import { PAYMENT_KIND_LABEL, PAYMENT_KINDS } from '@/lib/status'
import type { PortalDashboardProps } from './PortalDashboard'
import { UploadProofModal } from './UploadProof'

type Sale = PortalDashboardProps['sale']
interface Transfer { title: string; amount: number; note?: string; account: BankAccount | null }

/** One transfer for the principal (with its late interest) and one for the GST; a single one when both go into the same account. */
function transfersOf({ exact, byKind }: PortalHomeSummary['payNow'], accounts: Sale['project']['accounts'], lateInterest: number): Transfer[] {
  const late = lateInterest > 0 ? `Includes ${formatCurrency(lateInterest)} late interest` : undefined
  const due = PAYMENT_KINDS.filter((k) => byKind[k].exact > 0)
  if (due.length === 2 && accounts.PRINCIPAL?.paidInto === 'BOTH') {
    return [{ title: 'Principal and GST', amount: exact, note: `Principal ${formatCurrency(byKind.PRINCIPAL.exact)} + GST ${formatCurrency(byKind.GST.exact)}`, account: accounts.PRINCIPAL }]
  }
  return due.map((k) => ({ title: PAYMENT_KIND_LABEL[k], amount: byKind[k].exact, note: k === 'PRINCIPAL' ? late : undefined, account: accounts[k] }))
}

/**
 * How to pay: the exact amounts (with paise, so a stage is not left a few paise short), the account each goes into and the
 * reference to quote, with a copy button each. It takes no payment: the buyer transfers from their own bank and uploads the proof.
 */
export default function HowToPay({ sale, payNow }: { sale: Sale; payNow: PortalHomeSummary['payNow'] }) {
  const [open, setOpen] = useState<'pay' | 'proof' | null>(null)
  const { accounts, contacts, name, companyName } = sale.project
  const lateInterest = sumRupees(sale.schedules.map((s) => s.interest))
  const transfers = transfersOf(payNow, accounts, lateInterest)
  const known = transfers.some((t) => t.account)
  const missing = transfers.filter((t) => !t.account)
  const main = contacts[0]
  const askText = `Hello, please send me the bank account for the ${missing.map((t) => t.title).join(' and ')} payment of Flat ${sale.unit.unitNumber}, ${name} (booking ${sale.saleNumber}).`

  return (
    <>
      <Button variant="primary" onClick={() => setOpen('pay')}>How to pay</Button>
      {open === 'proof' && <UploadProofModal sale={sale} payNow={payNow} onClose={() => setOpen(null)} />}
      {open === 'pay' && (
        <Modal
          title="How to pay"
          onClose={() => setOpen(null)}
          footer={
            <>
              {main && missing.length === 0 && <ButtonLink href={main.tel} aria-label={`Call the office on ${main.label}`}><Phone aria-hidden="true" /> Call office</ButtonLink>}
              {main && missing.length > 0 && <ButtonLink href={whatsappLink(main.digits, askText)} target="_blank" rel="noreferrer"><WhatsAppLogo /> Ask on WhatsApp</ButtonLink>}
              <Button variant="primary" onClick={() => setOpen('proof')}><Upload aria-hidden="true" /> I have paid</Button>
            </>
          }
        >
          <div className="stack">
            {known && (
              <p>
                {transfers.length > 1 && <><strong>Make 2 separate transfers.</strong> Principal and GST go into different accounts. </>}
                Pay from your bank by NEFT, RTGS or IMPS, then tap <strong>I have paid</strong> and upload the proof
              </p>
            )}
            {transfers.map((t, i) => (
              <section key={t.title} className="panel" aria-label={t.title}>
                <h3 className="portal-transfer-title">{transfers.length > 1 && `${i + 1}. `}{t.title}</h3>
                <CopyRow label="Amount" value={formatCurrency(t.amount)} copy={t.amount.toFixed(2)} of={t.title} />
                {t.note && <p className="text-sm text-muted">{t.note}</p>}
                {t.account ? (
                  <>
                    <CopyRow label="Account name" value={t.account.accountName} of={t.title} />
                    <CopyRow label="Account number" value={t.account.accountNumber} of={t.title} />
                    <CopyRow label="IFSC" value={t.account.ifsc} of={t.title} />
                    <CopyRow label="Bank" value={t.account.bankName} of={t.title} />
                  </>
                ) : (
                  <p className="mt-3">This bank account is not here yet. Please ask the office{main ? '' : `, ${companyName},`} for it before you pay</p>
                )}
              </section>
            ))}
            {known && (
              <>
                <CopyRow label="Write in remarks" value={`${sale.unit.unitNumber} ${sale.saleNumber}`} />
                <p className="text-sm text-muted">If you deduct TDS, take it off the principal, not the GST</p>
                <Alert variant="warning">If anyone sends you different account details, call the office before you pay</Alert>
              </>
            )}
          </div>
        </Modal>
      )}
    </>
  )
}

/** `of` names the transfer it belongs to, for a screen reader: "Copy account number for GST" */
function CopyRow({ label, value, copy = value, of }: { label: string; value: string; copy?: string; of?: string }) {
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
      <Button size="sm" onClick={onCopy} aria-label={`Copy ${label.toLowerCase()}${of ? ` for ${of}` : ''}`}><Copy aria-hidden="true" /> Copy</Button>
    </div>
  )
}
