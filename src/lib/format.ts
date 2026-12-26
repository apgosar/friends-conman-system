/**
 * The only place numbers, money and dates are turned into text. UI, API, PDFs, emails and WhatsApp all call these, so a
 * rupee amount or a date reads the same wherever it appears. Indian digit grouping (12,34,567), DD/MM/YYYY dates.
 * Client-safe (no server imports).
 */
const LOCALE = 'en-IN'

type DateInput = Date | string | number

const asDate = (d: DateInput) => (d instanceof Date ? d : new Date(d))
const asNumber = (n: number | string | null | undefined) => (typeof n === 'number' ? n : Number(n ?? 0))

/** 1234567.5 -> "12,34,567.5" (up to `maxDecimals` places, no trailing zeros) */
export const formatNumber = (n: number | string | null | undefined, maxDecimals = 2): string =>
  asNumber(n).toLocaleString(LOCALE, { maximumFractionDigits: maxDecimals })

/** 1234567.5 -> "12,34,567.50": fixed two decimals, no symbol (letters, receipts, tables of amounts) */
export const formatMoney = (n: number | string | null | undefined): string =>
  asNumber(n).toLocaleString(LOCALE, { minimumFractionDigits: 2, maximumFractionDigits: 2 })

/** 1234567.5 -> "₹12,34,567.5": inline amounts in sentences and badges */
export const formatRupees = (n: number | string | null | undefined, maxDecimals = 2): string => `₹${formatNumber(n, maxDecimals)}`

/** 1234567.5 -> "₹12,34,567.50": the standard way to show a money value on screen */
export function formatCurrency(amount: number | string, maxDecimals = 2): string {
  const num = typeof amount === 'string' ? parseFloat(amount) : amount
  return new Intl.NumberFormat(LOCALE, { style: 'currency', currency: 'INR', maximumFractionDigits: maxDecimals }).format(num)
}

/** A short amount for headline cards and chart axes: ₹1.20 Cr, ₹3.50 L, ₹4.2 K. Show the exact figure on hover or nearby. */
export function formatRupeesCompact(amount: number): string {
  if (amount >= 10_000_000) return `₹${(amount / 10_000_000).toFixed(2)}\u00a0Cr`
  if (amount >= 100_000) return `₹${(amount / 100_000).toFixed(2)}\u00a0L`
  if (amount >= 1000) return `₹${(amount / 1000).toFixed(1)}\u00a0K`
  return `₹${Math.round(amount)}`
}

/** 17/10/2026 */
export const formatDate = (date: DateInput): string => asDate(date).toLocaleDateString(LOCALE, { day: '2-digit', month: '2-digit', year: 'numeric' })

/** 15th April 2024: dates written into letters ("Agreement for Sale dated 15th April 2024") */
export function formatDateLong(date: DateInput): string {
  const d = asDate(date)
  const day = Number(d.toLocaleDateString(LOCALE, { day: 'numeric' }))
  const suffix = day % 100 >= 11 && day % 100 <= 13 ? 'th' : ({ 1: 'st', 2: 'nd', 3: 'rd' } as Record<number, string>)[day % 10] ?? 'th'
  return `${day}${suffix} ${d.toLocaleDateString(LOCALE, { month: 'long', year: 'numeric' })}`
}

/** 17 Oct */
export const formatDateShort = (date: DateInput): string => asDate(date).toLocaleDateString(LOCALE, { day: 'numeric', month: 'short' })

/** 17/10/2026, 3:45:12 pm */
export const formatDateTime = (date: DateInput): string => asDate(date).toLocaleString(LOCALE)

/** Oct 26 */
export const formatMonthYear = (date: DateInput): string => asDate(date).toLocaleString(LOCALE, { month: 'short', year: '2-digit' })

/** October 2026: a month a buyer reads ("Oct 26" could be taken for a day) */
export const formatMonthYearLong = (date: DateInput): string => asDate(date).toLocaleString(LOCALE, { month: 'long', year: 'numeric' })

/** October (or Oct): a month where the year is plain from the rest */
export const formatMonthName = (date: DateInput, width: 'long' | 'short' = 'long'): string => asDate(date).toLocaleString(LOCALE, { month: width })

/** 17 Oct 2026, 03:45 pm: build stamps and log headers */
export const formatDateTimeLong = (date: DateInput): string =>
  asDate(date).toLocaleString(LOCALE, { day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' })

/**
 * An amount in words under a figure on a form, so the person typing it can check it: 1050000.5 -> "Rupees Ten Lakh Fifty
 * Thousand and Fifty Paise Only". Empty for nothing, zero or a value that is not a number.
 */
export function amountInWords(amount: number | string | null | undefined): string {
  const n = Number(amount)
  if (!Number.isFinite(n) || n <= 0) return ''
  const paise = Math.round(n * 100) % 100
  const rupees = Math.floor(Math.round(n * 100) / 100)
  const words = (k: number) => numberToWords(k).replace(/ Only$/, '')
  if (rupees === 0) return `${words(paise)} Paise Only`
  return `Rupees ${words(rupees)}${paise ? ` and ${words(paise)} Paise` : ''} Only`
}

/** Converts a number to Indian words (150000 -> "One Lakh Fifty Thousand Only"). */
export function numberToWords(amount: number): string {
  if (amount === 0) return 'Zero'
  const ones = [
    '', 'One', 'Two', 'Three', 'Four', 'Five', 'Six', 'Seven', 'Eight', 'Nine',
    'Ten', 'Eleven', 'Twelve', 'Thirteen', 'Fourteen', 'Fifteen', 'Sixteen',
    'Seventeen', 'Eighteen', 'Nineteen',
  ]
  const tens = ['', '', 'Twenty', 'Thirty', 'Forty', 'Fifty', 'Sixty', 'Seventy', 'Eighty', 'Ninety']

  function belowThousand(n: number): string {
    if (n < 20) return ones[n]
    if (n < 100) return tens[Math.floor(n / 10)] + (n % 10 ? ' ' + ones[n % 10] : '')
    return ones[Math.floor(n / 100)] + ' Hundred' + (n % 100 ? ' ' + belowThousand(n % 100) : '')
  }

  const crore = Math.floor(amount / 10000000)
  const lakh = Math.floor((amount % 10000000) / 100000)
  const thousand = Math.floor((amount % 100000) / 1000)
  const rest = Math.floor(amount % 1000)

  let result = ''
  if (crore) result += belowThousand(crore) + ' Crore '
  if (lakh) result += belowThousand(lakh) + ' Lakh '
  if (thousand) result += belowThousand(thousand) + ' Thousand '
  if (rest) result += belowThousand(rest)
  return result.trim() + ' Only'
}
