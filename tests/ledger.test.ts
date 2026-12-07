import { describe, expect, it } from 'vitest'
import { buildSaleLedger, ledgerWhatsappRecipients, type LedgerSaleInput } from '@/lib/ledger'
import { buildLedgerHtml, type LedgerHtmlInput } from '@/lib/ledger-pdf'

const baseProject = {
  interestEnabled: true,
  interestRatePercent: 12,
  interestGraceDays: 7,
  interestDefaultOrder: 'INTEREST_FIRST',
  interestOnDemand: 'WHEN_ACCRUED',
}

describe('buildSaleLedger', () => {
  it('builds a chronological ledger with grouped receipts, TDS, interest, waivers and offline charges while excluding reversed payments', () => {
    const asOf = new Date('2026-06-20T06:00:00Z')
    const sale: LedgerSaleInput = {
      bookingDate: new Date('2026-04-01T06:00:00Z'),
      agreementDate: new Date('2026-04-03T06:00:00Z'),
      agreementValue: 1000000,
      gstAmount: 50000,
      project: baseProject,
      paymentSchedules: [
        {
          id: 'sch-booking',
          description: 'Booking',
          principalAmount: 200000,
          gstAmount: 10000,
          demandGeneratedDate: new Date('2026-04-01T06:00:00Z'),
          dueDate: new Date('2026-04-16T06:00:00Z'),
          status: 'PAID',
          payments: [
            {
              id: 'pmt-1',
              amount: 200000,
              gstPaid: 10000,
              interestPaid: 0,
              mode: 'NEFT',
              referenceNumber: 'UTR1001',
              receiptNumber: 'RCP-0001',
              paymentDate: new Date('2026-04-05T06:00:00Z'),
            },
            {
              id: 'pmt-reversed',
              amount: 50000,
              gstPaid: 0,
              interestPaid: 0,
              mode: 'NEFT',
              receiptNumber: 'RCP-REV',
              paymentDate: new Date('2026-04-06T06:00:00Z'),
              deletedAt: new Date('2026-04-07T06:00:00Z'),
            },
          ],
        },
        {
          id: 'sch-stamp',
          description: 'Stamp Duty and Registration',
          principalAmount: 90000,
          gstAmount: 0,
          demandGeneratedDate: new Date('2026-04-02T06:00:00Z'),
          status: 'PAID',
          payments: [],
        },
        {
          id: 'sch-plinth',
          description: 'Plinth Complete',
          principalAmount: 300000,
          gstAmount: 15000,
          demandGeneratedDate: new Date('2026-05-01T06:00:00Z'),
          dueDate: new Date('2026-05-15T06:00:00Z'),
          status: 'OVERDUE_30',
          payments: [
            {
              id: 'pmt-tds',
              amount: 3000,
              gstPaid: 0,
              interestPaid: 0,
              mode: 'TDS',
              referenceNumber: '26QB-999',
              receiptNumber: 'TDS-1',
              paymentDate: new Date('2026-05-10T06:00:00Z'),
            },
            // Split receipt RCP-0002 covering Plinth and Slab 1
            {
              id: 'pmt-2a',
              amount: 100000,
              gstPaid: 15000,
              interestPaid: 0,
              mode: 'RTGS',
              referenceNumber: 'RTGS2002',
              receiptNumber: 'RCP-0002',
              paymentDate: new Date('2026-05-12T06:00:00Z'),
            },
          ],
          interestWaivers: [
            {
              id: 'waiv-1',
              amount: 500,
              reason: 'Goodwill waiver',
              createdAt: new Date('2026-06-15T06:00:00Z'),
            },
          ],
        },
        {
          id: 'sch-slab1',
          description: '1st Slab',
          principalAmount: 200000,
          gstAmount: 10000,
          demandGeneratedDate: new Date('2026-05-12T06:00:00Z'),
          dueDate: new Date('2026-05-26T06:00:00Z'),
          status: 'PARTIALLY_PAID',
          payments: [
            {
              id: 'pmt-2b',
              amount: 50000,
              gstPaid: 0,
              interestPaid: 0,
              mode: 'RTGS',
              referenceNumber: 'RTGS2002',
              receiptNumber: 'RCP-0002',
              paymentDate: new Date('2026-05-12T06:00:00Z'),
            },
          ],
        },
        {
          id: 'sch-possession',
          description: 'On Possession',
          principalAmount: 300000,
          gstAmount: 15000,
          status: 'UPCOMING',
          payments: [],
        },
      ],
    }

    const ledger = buildSaleLedger(sale, asOf)

    // Offline charge: charged and paid outside the app on the agreement date, so it is in the totals but leaves the balance alone
    const stamp = ledger.entries.filter((e) => e.particulars.includes('Stamp Duty'))
    expect(stamp.map((e) => [e.kind, e.debit, e.credit])).toEqual([['DEMAND', 90000, 0], ['PAYMENT', 0, 90000]])
    expect(stamp.every((e) => e.date.toISOString() === '2026-04-03T06:00:00.000Z')).toBe(true)
    expect(stamp[1].particulars).toContain('Paid outside Neev CMS')
    expect(stamp[0].balance).toBe(stamp[1].balance + 90000)
    expect(ledger.summary.offlinePaid).toBe(90000)
    // Reversed payment must not appear
    expect(ledger.entries.some((e) => e.reference === 'RCP-REV')).toBe(false)

    // Multi-demand receipt RCP-0002 must be grouped into a single credit entry of 1,65,000 with Principal + GST split
    const rcp2 = ledger.entries.filter((e) => e.reference === 'RCP-0002')
    expect(rcp2).toHaveLength(1)
    expect(rcp2[0].credit).toBe(165000)
    expect(rcp2[0].particulars).toContain('Plinth Complete')
    expect(rcp2[0].particulars).toContain('1st Slab')
    expect(rcp2[0].detail).toContain('Principal')
    expect(rcp2[0].detail).toContain('GST')

    // TDS and waiver entries present
    expect(ledger.entries.some((e) => e.kind === 'TDS' && e.credit === 3000)).toBe(true)
    expect(ledger.entries.some((e) => e.kind === 'WAIVER' && e.credit === 500)).toBe(true)
    expect(ledger.entries.some((e) => e.kind === 'INTEREST' && e.debit > 0)).toBe(true)

    // Summary totals, Principal/GST/Interest split, and running balance consistency
    expect(ledger.summary.totalBilled).toBe(825000) // 210k + 90k stamp duty + 315k + 210k
    expect(ledger.summary.principalBilled).toBe(790000)
    expect(ledger.summary.gstBilled).toBe(35000)
    expect(ledger.summary.totalPayments).toBe(465000) // 210k + 90k paid outside + 165k
    expect(ledger.summary.principalPaid).toBe(440000)
    expect(ledger.summary.gstPaid).toBe(25000)
    expect(ledger.summary.tdsAdjusted).toBe(3000)
    expect(ledger.summary.interestWaived).toBe(500)
    expect(ledger.summary.principalBalance).toBe(347000) // 700k - 350k - 3k TDS
    expect(ledger.summary.gstBalance).toBe(10000) // 35k - 25k
    expect(Number((ledger.summary.principalBalance + ledger.summary.gstBalance + ledger.summary.interestBalance).toFixed(2))).toBe(ledger.summary.closingBalance)
    expect(ledger.summary.upcomingAmount).toBe(315000)
    expect(ledger.summary.totalDebits).toBe(Number((ledger.summary.totalBilled + ledger.summary.interestAccrued).toFixed(2)))
    expect(ledger.summary.totalCredits).toBe(468500)
    expect(ledger.entries[ledger.entries.length - 1].balance).toBe(ledger.summary.closingBalance)
  })

  it('produces a negative advance credit balance when a buyer pays ahead of an upcoming milestone', () => {
    const sale: LedgerSaleInput = {
      bookingDate: new Date('2026-04-01T06:00:00Z'),
      agreementValue: 500000,
      gstAmount: 25000,
      project: { ...baseProject, interestEnabled: false },
      paymentSchedules: [
        {
          id: 'sch-booking',
          description: 'Booking',
          principalAmount: 100000,
          gstAmount: 5000,
          demandGeneratedDate: new Date('2026-04-01T06:00:00Z'),
          status: 'PAID',
          payments: [
            {
              id: 'p1',
              amount: 100000,
              gstPaid: 5000,
              mode: 'UPI',
              receiptNumber: 'RCP-1',
              paymentDate: new Date('2026-04-02T06:00:00Z'),
            },
          ],
        },
        {
          id: 'sch-next',
          description: 'Plinth',
          principalAmount: 400000,
          gstAmount: 20000,
          status: 'UPCOMING',
          payments: [
            {
              id: 'p2',
              amount: 50000,
              gstPaid: 0,
              mode: 'UPI',
              receiptNumber: 'RCP-1',
              paymentDate: new Date('2026-04-02T06:00:00Z'),
            },
          ],
        },
      ],
    }

    const ledger = buildSaleLedger(sale, new Date('2026-04-10T06:00:00Z'))
    expect(ledger.summary.closingBalance).toBe(-50000)
    expect(ledger.summary.upcomingAmount).toBe(420000)
  })

  it('leaves stamp duty out of the statement until the agreement is registered, and counts it as not yet due', () => {
    const sale: LedgerSaleInput = {
      bookingDate: new Date('2026-04-01T06:00:00Z'),
      agreementValue: 500000,
      gstAmount: 25000,
      project: { ...baseProject, interestEnabled: false },
      paymentSchedules: [
        { id: 'b', description: 'Booking', principalAmount: 100000, gstAmount: 5000, demandGeneratedDate: new Date('2026-04-01T06:00:00Z'), status: 'PAID', payments: [{ id: 'p1', amount: 100000, gstPaid: 5000, mode: 'UPI', receiptNumber: 'RCP-1', paymentDate: new Date('2026-04-02T06:00:00Z') }] },
        { id: 's', description: 'Stamp Duty and Registration', principalAmount: 40000, gstAmount: 0, status: 'UPCOMING', payments: [] },
      ],
    }
    const ledger = buildSaleLedger(sale, new Date('2026-04-10T06:00:00Z'))
    expect(ledger.entries.some((e) => e.particulars.includes('Stamp Duty'))).toBe(false)
    expect(ledger.summary.upcomingAmount).toBe(40000)
    expect(ledger.summary.offlinePaid).toBe(0)
    expect(ledger.summary.closingBalance).toBe(0)
  })
})

describe('ledgerWhatsappRecipients', () => {
  it('filters receiveComms and deduplicates buyers sharing the same mobile number', () => {
    const recipients = ledgerWhatsappRecipients([
      { id: 'b1', fullName: 'Asha', whatsappNumber: '+91 9876543210', receiveComms: true },
      { id: 'b2', fullName: 'Raj', whatsappNumber: '9876543210', receiveComms: true },
      { id: 'b3', fullName: 'Meera', whatsappNumber: '+91 9123456789', receiveComms: false },
      { id: 'b4', fullName: 'Vikram', whatsappNumber: null, receiveComms: true },
      { id: 'b5', fullName: 'Neha', whatsappNumber: '+91 9000011111', receiveComms: true },
    ])
    expect(recipients.map((r) => r.id)).toEqual(['b1', 'b5'])
    expect(recipients[0].digits).toBe('919876543210')
  })
})

describe('buildLedgerHtml', () => {
  it('escapes user-supplied text to prevent HTML injection in the PDF', () => {
    const sale: LedgerHtmlInput = {
      saleNumber: 'NC-001',
      bookingDate: new Date('2026-04-01T06:00:00Z'),
      agreementValue: 1000000,
      gstAmount: 50000,
      project: {
        ...baseProject,
        interestEnabled: false,
        name: 'Heights <script>alert(1)</script>',
        address: 'Plot 1',
        city: 'Mumbai',
        singleWing: true,
        company: {
          name: 'Dev & Co',
          address: 'Mumbai',
          contactNumbers: '+91 9876543210',
          quoteMarginTopMm: 40,
          quoteMarginBottomMm: 30,
        },
      },
      unit: {
        unitNumber: '101',
        configuration: '2BHK',
        carpetAreaSqft: 850,
        floor: { floorNumber: 1, wing: { name: 'A' } },
      },
      buyers: [{ fullName: '<b>Priya</b>' }],
      paymentSchedules: [],
    }

    const ledger = buildSaleLedger(sale, new Date('2026-04-10T06:00:00Z'))
    const html = buildLedgerHtml(sale, ledger, 'data:image/png;base64,AAAA')
    expect(html).not.toContain('<script>')
    expect(html).toContain('&lt;script&gt;alert(1)&lt;/script&gt;')
    expect(html).toContain('&lt;b&gt;Priya&lt;/b&gt;')
    expect(html).toContain('Dev &amp; Co')
    expect(html).toContain('@page { size: A4; margin: 0; }')
    expect(html).toContain('class="letterhead-bg"')
    expect(html).toContain('height: 40mm')
  })

  it('does not duplicate the city when project address already includes it', () => {
    const sale: LedgerHtmlInput = {
      saleNumber: 'NC-002',
      bookingDate: new Date('2026-04-01T06:00:00Z'),
      agreementValue: 1000000,
      gstAmount: 50000,
      project: {
        ...baseProject,
        interestEnabled: false,
        name: 'Star Crest',
        address: 'Borivali (W), Mumbai - 400092',
        city: 'Mumbai',
        singleWing: false,
        company: {
          name: 'Dev LLP',
          address: 'Mumbai',
          quoteMarginTopMm: 40,
          quoteMarginBottomMm: 30,
        },
      },
      unit: {
        unitNumber: 'A-101',
        configuration: '2BHK',
        carpetAreaSqft: 850,
        floor: { floorNumber: 1, wing: { name: 'A' } },
      },
      buyers: [{ fullName: 'Ankur' }],
      paymentSchedules: [],
    }
    const html = buildLedgerHtml(sale, buildSaleLedger(sale, new Date('2026-04-10T06:00:00Z')))
    expect(html).toContain('Borivali (W), Mumbai - 400092')
    expect(html).not.toContain('Mumbai - 400092, Mumbai')
  })
})
