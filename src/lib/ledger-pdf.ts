import { floorLabel } from '@/lib/building-structure'
import { prisma } from '@/lib/db'
import { formatCurrency, formatDate, formatMoney } from '@/lib/format'
import { escapeHtml } from '@/lib/html-escape'
import { buildSaleLedger, type LedgerSaleInput, type SaleLedger } from '@/lib/ledger'
import { applyPdfLetterhead, detectLetterheadMargins, loadLetterhead } from '@/lib/letterhead'
import { SCHEDULE_ORDER } from '@/lib/payment-plans'
import { renderHtmlToPdf } from '@/lib/pdf/renderer'
import { OFFLINE_CHARGE_STATEMENT_NOTE } from '@/lib/sale-summary'
import { formatPhoneList } from '@/lib/phone'
import { QUOTE_EDGE_MM } from '@/lib/quote-layout'
import { LEDGER_ENTRY_KIND } from '@/lib/status'

const MOVED_FROM = { select: { sale: { select: { saleNumber: true, unit: { select: { unitNumber: true } } } } } } as const

/** Load a sale with all relations required to build its ledger, render its PDF, or share it on WhatsApp. */
export async function loadSaleForLedger(saleId: string) {
  return prisma.sale.findUnique({
    where: { id: saleId },
    include: {
      project: {
        include: {
          company: {
            select: {
              name: true,
              address: true,
              contactNumbers: true,
              letterheadUrl: true,
              quoteMarginTopMm: true,
              quoteMarginBottomMm: true,
            },
          },
        },
      },
      unit: {
        include: {
          floor: {
            include: { wing: true },
          },
        },
      },
      buyers: { orderBy: { sequence: 'asc' } },
      paymentSchedules: {
        include: {
          milestone: true,
          payments: { include: { movedFrom: MOVED_FROM } },
          interestWaivers: true,
        },
        orderBy: SCHEDULE_ORDER,
      },
      closure: { include: { newSale: { select: { id: true, saleNumber: true, unit: { select: { unitNumber: true } } } } } },
      refunds: { orderBy: [{ refundDate: 'asc' }, { createdAt: 'asc' }] },
    },
  })
}

export type SaleForLedger = NonNullable<Awaited<ReturnType<typeof loadSaleForLedger>>>

export interface LedgerHtmlInput extends LedgerSaleInput {
  saleNumber: string
  project: LedgerSaleInput['project'] & {
    name: string
    address: string
    city: string
    singleWing: boolean
    contactNumbers?: string | null
    company: {
      name: string
      address: string
      contactNumbers?: string | null
      letterheadUrl?: string | null
      quoteMarginTopMm: number
      quoteMarginBottomMm: number
    }
  }
  unit: {
    unitNumber: string
    configuration: string
    carpetAreaSqft: number
    floor: {
      floorNumber: number
      wing: { name: string }
    }
  }
  buyers: { fullName: string }[]
}

const formatSignedBalance = (amount: number): string =>
  amount < 0 ? `${formatMoney(Math.abs(amount))} Cr` : formatMoney(amount)

/** Build the A4 HTML document for a sale's Statement of Account. Pure and testable without Chromium. */
export function buildLedgerHtml(sale: LedgerHtmlInput, ledger: SaleLedger, letterhead = '', reserveMargins = false): string {
  const e = (v: unknown) => escapeHtml(String(v ?? ''))
  const { summary, entries } = ledger

  const hasLetterhead = Boolean(letterhead || reserveMargins)
  const topMm = hasLetterhead ? sale.project.company.quoteMarginTopMm : QUOTE_EDGE_MM
  const bottomMm = hasLetterhead ? sale.project.company.quoteMarginBottomMm : QUOTE_EDGE_MM
  const buyerNames = sale.buyers.map((b) => b.fullName).filter(Boolean).join(', ') || '—'
  const unitMeta = [
    sale.project.singleWing ? '' : `${sale.unit.floor.wing.name} Wing`,
    `Floor ${floorLabel(sale.unit.floor.floorNumber)}`,
    sale.unit.configuration,
    `${sale.unit.carpetAreaSqft} sqft`,
  ].filter(Boolean).join(' · ')
  const contactNumbers = formatPhoneList(sale.project.contactNumbers ?? sale.project.company.contactNumbers)
  const addressLine = sale.project.city && !sale.project.address.toLowerCase().includes(sale.project.city.toLowerCase())
    ? `${sale.project.address}, ${sale.project.city}`
    : sale.project.address
  const formatSignedCurrency = (n: number) => (n < 0 ? `${formatCurrency(Math.abs(n))} Cr` : formatCurrency(n))
  const billedSub = [
    `Principal: ${formatCurrency(summary.principalBilled)}`,
    `GST: ${formatCurrency(summary.gstBilled)}`,
    summary.interestAccrued > 0 ? `Interest: ${formatCurrency(summary.interestAccrued)}` : '',
  ].filter(Boolean).join('<br />')
  const receivedSub = [
    `Principal: ${formatCurrency(summary.principalPaid)}`,
    `GST: ${formatCurrency(summary.gstPaid)}`,
    summary.tdsAdjusted > 0 ? `TDS: ${formatCurrency(summary.tdsAdjusted)}` : '',
    summary.interestPaid > 0 ? `Interest: ${formatCurrency(summary.interestPaid)}` : '',
    summary.interestWaived > 0 ? `Waived: ${formatCurrency(summary.interestWaived)}` : '',
  ].filter(Boolean).join('<br />')
  const balanceSub = [
    `Principal: ${formatSignedCurrency(summary.principalBalance)}`,
    `GST: ${formatSignedCurrency(summary.gstBalance)}`,
    summary.interestBalance > 0 ? `Interest: ${formatCurrency(summary.interestBalance)}` : '',
  ].filter(Boolean).join('<br />')
  const balanceLabel = summary.closingBalance < 0 ? 'Advance Credit' : 'Balance Outstanding'
  const balanceValue = summary.closingBalance < 0
    ? `${formatCurrency(Math.abs(summary.closingBalance))} Cr`
    : formatCurrency(summary.closingBalance)

  const rowsHtml = entries.length === 0
    ? `<tr><td colspan="6" class="empty">No demands or payments recorded yet.</td></tr>`
    : entries.map((entry) => {
        const kindLabel = LEDGER_ENTRY_KIND[entry.kind]?.label ?? entry.kind
        const detailHtml = entry.detail ? `<div class="sub">${e(entry.detail)}</div>` : ''
        const refText = entry.reference ? e(entry.reference) : '—'
        return `
          <tr>
            <td class="nowrap">${e(formatDate(entry.date))}</td>
            <td>
              <div class="particulars">${e(entry.particulars)}</div>
              ${detailHtml}
            </td>
            <td class="nowrap"><span class="tag tag-${e(entry.kind.toLowerCase())}">${e(kindLabel)}</span>${entry.reference ? `<div class="sub">${refText}</div>` : ''}</td>
            <td class="num">${entry.debit > 0 ? e(formatMoney(entry.debit)) : '—'}</td>
            <td class="num credit">${entry.credit > 0 ? e(formatMoney(entry.credit)) : '—'}</td>
            <td class="num bal">${e(formatSignedBalance(entry.balance))}</td>
          </tr>`
      }).join('')

  return `<!DOCTYPE html>
<html>
<head>
  <meta charset="utf-8" />
  <title>Ledger - ${e(sale.saleNumber)}</title>
  <style>
    @page { size: A4; margin: 0; }
    * { box-sizing: border-box; }
    html, body {
      margin: 0;
      padding: 0;
      font-family: 'Helvetica Neue', Helvetica, Arial, sans-serif;
      color: #1e293b;
      font-size: 11px;
      line-height: 1.45;
    }
    .letterhead-bg {
      position: fixed;
      top: 0;
      left: 0;
      width: 210mm;
      height: 297mm;
      display: block;
      object-fit: fill;
      z-index: -1;
    }
    .page-frame { width: 100%; border-collapse: collapse; border: 0; }
    .page-frame > thead > tr > td { height: ${topMm}mm; padding: 0; border: 0; }
    .page-frame > tfoot > tr > td { height: ${bottomMm}mm; padding: 0; border: 0; }
    .page-body { padding: 0 ${QUOTE_EDGE_MM}mm; border: 0; vertical-align: top; }
    .header { display: flex; justify-content: space-between; align-items: flex-start; border-bottom: 2px solid #0f172a; padding-bottom: 12px; margin-bottom: 16px; gap: 16px; }
    .title { font-size: 20px; font-weight: 700; color: #0f172a; margin: 0; }
    .subtitle { font-size: 11px; color: #64748b; margin: 3px 0 0; }
    .project-box { text-align: right; max-width: 55%; }
    .project-name { font-size: 14px; font-weight: 700; color: #0f172a; margin: 0; }
    .meta-grid { display: flex; flex-wrap: wrap; gap: 8px 20px; background: #f8fafc; border: 1px solid #e2e8f0; border-radius: 6px; padding: 10px 14px; margin-bottom: 14px; }
    .meta-item { min-width: 140px; flex: 1 1 28%; }
    .meta-label { font-size: 9px; text-transform: uppercase; letter-spacing: 0.5px; color: #64748b; font-weight: 700; }
    .meta-val { font-size: 11.5px; font-weight: 600; color: #0f172a; margin-top: 2px; }
    .summary-strip { display: flex; gap: 10px; margin-bottom: 16px; }
    .summary-card { flex: 1; display: flex; flex-direction: column; justify-content: space-between; border: 1px solid #e2e8f0; border-radius: 6px; padding: 8px 10px; background: #fff; }
    .summary-card.highlight { border-color: #cbd5e1; background: #f8fafc; }
    .summary-val { font-size: 13px; font-weight: 700; color: #0f172a; margin-top: 4px; }
    .summary-val.credit { color: #15803d; }
    .summary-val.due { color: #b91c1c; }
    .ledger-table { width: 100%; border-collapse: collapse; margin-bottom: 14px; }
    .ledger-table thead { display: table-header-group; }
    .ledger-table tr { page-break-inside: avoid; }
    .ledger-table th, .ledger-table td { padding: 6px 8px; text-align: left; border-bottom: 1px solid #e2e8f0; vertical-align: top; }
    .ledger-table th { background: #0f172a; color: #fff; font-size: 9.5px; font-weight: 700; text-transform: uppercase; letter-spacing: 0.4px; }
    .ledger-table th.num, .ledger-table td.num { text-align: right; white-space: nowrap; font-variant-numeric: tabular-nums; }
    .ledger-table td.credit { color: #15803d; font-weight: 600; }
    .ledger-table td.bal { font-weight: 600; color: #0f172a; }
    .nowrap { white-space: nowrap; }
    .particulars { font-weight: 600; color: #0f172a; }
    .sub { font-size: 9.5px; color: #64748b; margin-top: 2px; }
    .tag { display: inline-block; padding: 1px 6px; border-radius: 999px; font-size: 9px; font-weight: 700; text-transform: uppercase; letter-spacing: 0.3px; background: #e2e8f0; color: #334155; }
    .tag-demand { background: #fef3c7; color: #92400e; }
    .tag-payment { background: #dcfce7; color: #166534; }
    .tag-tds { background: #e0f2fe; color: #075985; }
    .tag-interest { background: #fee2e2; color: #991b1b; }
    .tag-waiver { background: #f1f5f9; color: #475569; }
    .ledger-table .total-row td { background: #f1f5f9; font-weight: 700; border-top: 2px solid #0f172a; border-bottom: 2px solid #0f172a; color: #0f172a; }
    .empty { text-align: center; color: #64748b; padding: 18px; }
    .note { font-size: 9.5px; color: #64748b; border-top: 1px solid #e2e8f0; padding-top: 8px; margin-top: 8px; }
  </style>
</head>
<body>
  ${letterhead ? `<img class="letterhead-bg" src="${letterhead}" alt="" />` : ''}
  <table class="page-frame">
    <thead><tr><td></td></tr></thead>
    <tfoot><tr><td></td></tr></tfoot>
    <tbody>
      <tr>
        <td class="page-body">
          <div class="header">
            <div>
              <h1 class="title">Statement of Account</h1>
              <p class="subtitle">Sale ${e(sale.saleNumber)} · From ${e(formatDate(sale.bookingDate))} to ${e(formatDate(summary.asOf))}</p>
            </div>
            <div class="project-box">
              <p class="project-name">${e(sale.project.name)}</p>
              <p class="subtitle">${e(sale.project.company.name)}<br />${e(addressLine)}</p>
            </div>
          </div>

          <div class="meta-grid">
            <div class="meta-item">
              <div class="meta-label">Buyer(s)</div>
              <div class="meta-val">${e(buyerNames)}</div>
            </div>
            <div class="meta-item">
              <div class="meta-label">Unit</div>
              <div class="meta-val">${e(sale.unit.unitNumber)}</div>
              <div class="sub">${e(unitMeta)}</div>
            </div>
            <div class="meta-item">
              <div class="meta-label">Agreement Value</div>
              <div class="meta-val">${e(formatCurrency(summary.agreementValue))}</div>
              <div class="sub">GST: ${e(formatCurrency(summary.gstAmount))}</div>
            </div>
          </div>

          <div class="summary-strip">
            <div class="summary-card">
              <div>
                <div class="meta-label">Total Billed</div>
                <div class="summary-val">${e(formatCurrency(summary.totalDebits))}</div>
              </div>
              <div class="sub">${billedSub}</div>
            </div>
            <div class="summary-card">
              <div>
                <div class="meta-label">Total Received</div>
                <div class="summary-val credit">${e(formatCurrency(summary.totalCredits))}</div>
              </div>
              <div class="sub">${receivedSub}</div>
            </div>
            <div class="summary-card highlight">
              <div>
                <div class="meta-label">${e(balanceLabel)}</div>
                <div class="summary-val ${summary.closingBalance > 0 ? 'due' : 'credit'}">${e(balanceValue)}</div>
              </div>
              <div class="sub">${balanceSub}</div>
            </div>
            <div class="summary-card">
              <div>
                <div class="meta-label">Upcoming Milestones</div>
                <div class="summary-val">${e(formatCurrency(summary.upcomingAmount))}</div>
              </div>
              <div class="sub">Agreement: ${e(formatCurrency(summary.agreementValue))}</div>
            </div>
          </div>

          <table class="ledger-table">
            <thead>
              <tr>
                <th>Date</th>
                <th>Particulars</th>
                <th>Type / Ref</th>
                <th class="num">Debit (₹)</th>
                <th class="num">Credit (₹)</th>
                <th class="num">Balance (₹)</th>
              </tr>
            </thead>
            <tbody>
              ${rowsHtml}
              <tr class="total-row">
                <td colspan="3">Total as of ${e(formatDate(summary.asOf))}</td>
                <td class="num">${e(formatMoney(summary.totalDebits))}</td>
                <td class="num">${e(formatMoney(summary.totalCredits))}</td>
                <td class="num">${e(formatSignedBalance(summary.closingBalance))}</td>
              </tr>
            </tbody>
          </table>

          <div class="note">
            ${e(OFFLINE_CHARGE_STATEMENT_NOTE)}.
            ${summary.upcomingAmount > 0 ? `Future milestone demands totalling ${e(formatCurrency(summary.upcomingAmount))} will be billed as construction progresses.` : ''}
            This is a computer-generated statement from ${e(sale.project.company.name)}${contactNumbers ? ` (Contact: ${e(contactNumbers)})` : ''}.
          </div>
        </td>
      </tr>
    </tbody>
  </table>
</body>
</html>`
}

/** Render the sale's Statement of Account as an A4 PDF buffer using the shared Chromium renderer. */
export async function renderSaleLedgerPdf(sale: SaleForLedger, asOf: Date = new Date()) {
  const ledger = buildSaleLedger(sale, asOf)
  const letterhead = await loadLetterhead(sale.project.company.letterheadUrl)
  const detected = await detectLetterheadMargins(letterhead, sale.project.company.letterheadUrl)
  const effectiveSale: LedgerHtmlInput = detected
    ? {
        ...sale,
        project: {
          ...sale.project,
          company: {
            ...sale.project.company,
            quoteMarginTopMm: Math.max(sale.project.company.quoteMarginTopMm, detected.topMm),
            quoteMarginBottomMm: Math.max(sale.project.company.quoteMarginBottomMm, detected.bottomMm),
          },
        },
      }
    : sale
  const html = buildLedgerHtml(
    effectiveSale,
    ledger,
    letterhead.kind === 'image' ? letterhead.dataUri : '',
    letterhead.kind === 'pdf',
  )
  let pdf = await renderHtmlToPdf(html, { margin: '0', omitBackground: letterhead.kind === 'pdf' })
  if (letterhead.kind === 'pdf') {
    pdf = await applyPdfLetterhead(pdf, letterhead.pdf)
  }
  const safeSale = sale.saleNumber.replace(/[^A-Za-z0-9._-]/g, '_')
  const safeUnit = sale.unit.unitNumber.replace(/[^A-Za-z0-9._-]/g, '_')
  const filename = `Ledger_${safeSale}_${safeUnit}.pdf`
  return { pdf, filename, ledger }
}
