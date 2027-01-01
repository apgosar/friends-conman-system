'use client'

import { ArrowLeft, ArrowRight, CircleCheck, CircleX, Download, Eye, FileCheck, FileText, PartyPopper, Plus, Ruler, ScanText, User, Users, X } from 'lucide-react'
import { useState } from 'react'
import Link from 'next/link'
import { useRouter } from 'next/navigation'
import { DEFAULT_PRICING, GST_RATE_OPTIONS, computeCharges, gstOn, type PricingConfig } from '@/lib/pricing'
import { percentOf, round2, sumRupees } from '@/lib/money'
import { belowMinimum, priceAtRate, ratePerSqft } from '@/lib/minimum-price'
import { PHONE_ERROR, normalizePhone } from '@/lib/phone'
import { wingTitle } from '@/lib/building-structure'
import { checkAgreementPartners } from '@/lib/companies'
import { formatAadhaar } from '@/lib/buyers'
import { OTHER_CHARGES_LABEL, computeOtherCharges } from '@/lib/other-charges'
import { OFFLINE_CHARGE_SHORT_NOTE } from '@/lib/sale-summary'
import { useAgreementPayments, type Demands } from './AgreementPayments'
import SwitchSummary, { type SwitchedSale } from './SwitchSummary'
import { previewSwitch } from '@/lib/sales/switch-preview'
import AgreementPartnerPicker, { defaultPartnerIds, type PartnerChoice } from './AgreementPartnerPicker'
import { BOOKING_LABEL, STAMP_DUTY_LABEL, catchUpPrincipal, isStandaloneCharge, SALE_TYPE_LABEL, UNIT_TYPE_LABEL, comboLabel, plansFor, schemeOf, unitTypeOfCategory, type PlanSaleType, type PlanSummary } from '@/lib/payment-plans'
import { scrollToFirstInvalid } from '@/lib/client/forms'

// Tax and pricing rules come from the selected project's settings (see lib/pricing.ts)

function fmt(n: number) {
  return formatCurrency(n, 0)
}

// ─── Validation helpers ──────────────────────────────────────
const PAN_REGEX = /^[A-Z]{5}[0-9]{4}[A-Z]{1}$/
const EMAIL_REGEX = /^[^\s@]+@[^\s@]+\.[^\s@]+$/

function validatePan(pan: string) {
  if (!pan) return ''
  return PAN_REGEX.test(pan.toUpperCase()) ? '' : 'Please enter valid PAN number'
}
function validateAadhaar(aadhaar: string) {
  const digits = aadhaar.replace(/\s/g, '')
  if (!digits) return ''
  return digits.length === 12 && /^\d{12}$/.test(digits) ? '' : 'Please enter valid Aadhar number'
}
function validateEmail(email: string) {
  if (!email) return ''
  return EMAIL_REGEX.test(email) ? '' : 'Please enter a valid email address'
}
function validatePhone(phone: string) {
  return normalizePhone(phone).ok ? '' : PHONE_ERROR
}

type PlanOption = PlanSummary & { bookingPercent: number; items: { milestoneId: string; name: string; sequence: number; percentOfAV: number; status: string }[] }
type ParkingSlot = { podium: string; floor: string; number: string; choice: Choice }
// A buyer the sale already has (editing) carries its id, and the masked PAN / Aadhaar saved: the real ones are never sent to the screen
type Buyer = { id?: string; fullName: string; panNumber: string; aadhaarNumber: string; address: string; email: string; whatsappNumber: string; receiveComms?: boolean; savedPan?: string | null; savedAadhaar?: string | null }
// The stamp duty + registration row has no milestone: it is demanded by hand from the sale page
// A row of a date-based plan has autoRaise and raiseOn (yyyy-mm-dd): the demand is raised and sent on that day. `raised`: it already was.
type ScheduleRow = { id?: string; milestoneId: string; description: string; principalAmount: number; gstAmount: number; isBooking?: boolean; sequence: number; percentOfAV?: number; paidPrincipal?: number; paidGst?: number; autoRaise?: boolean; raiseOn?: string; raised?: boolean }
type PlanKind = 'MILESTONE' | 'DATED'

/** A sale being edited: what the screen starts with. Money and parking are as saved; buyers carry only the masked PAN and Aadhaar. */
export interface EditingSale {
  /** Set for a new sale that still waits for approval: it is not a sale yet, so it has no id, number, demands or payments */
  request?: { id: string; version: number; sentBack: boolean; note: string | null }
  saleId: string
  saleNumber: string
  projectId: string
  unitId: string
  saleType: string
  tenantId: string
  agreementValue: number
  gstRate: number
  gstAmount: number
  stampDuty: number
  registrationCharges: number
  carParkingCharges: number
  bookingAmount: number | null
  bookingDate: string
  parkingCount: number
  parkingSlotIds: string[]
  parkingTexts: { podium: string; floor: string; number: string }
  buyers: Buyer[]
  rows: ScheduleRow[]
  commsEnabled: boolean
}

/** A buyer who moves to another unit of the project: a new sale, that starts with the buyers and the parking of the old one. */
export type SwitchingSale = SwitchedSale & Pick<EditingSale, 'projectId' | 'saleType' | 'tenantId' | 'parkingCount' | 'parkingSlotIds' | 'parkingTexts' | 'buyers'>

const emptyBuyer = (): Buyer => ({ fullName: '', panNumber: '', aadhaarNumber: '', address: '', email: '', whatsappNumber: '' })

// ─── Step indicator ──────────────────────────────────────────
import { Alert, AmountInWords, Button, CheckboxField, Input, PhoneField, SelectField, StepBar, Stepper, Table, Td, TextField, Textarea, TextareaField, useConfirm, useToast } from '@/components/ui'
import { ApiError, errorMessage, fetchJson, jsonRequest } from '@/lib/client/api'
import KycPasswordModal from './KycPasswordModal'
import NameMismatchModal from './NameMismatchModal'
import { namesMatch } from '@/lib/names'
import { NO_CHOICE, NO_VALUE, choose, explicitPick, pickedSlot, pickText, typesFitting, valuesFor, type Choice, type PickSlot } from '@/lib/parking'
import { amountInWords, formatCurrency, formatNumber } from '@/lib/format'

// ─── Main Wizard ─────────────────────────────────────────────
// The project's units grouped by wing (A, B ... then the commercial block), each wing's units in natural order
const unitsGroupedByWing = (units: any[]): [string, any[]][] => {
  const byWing = new Map<string, any[]>()
  for (const u of units) byWing.set(u.wingName, [...(byWing.get(u.wingName) ?? []), u])
  const natural = (a: string, b: string) => a.localeCompare(b, undefined, { numeric: true, sensitivity: 'base' })
  return [...byWing.entries()]
    .sort(([a], [b]) => natural(a, b))
    .map(([wing, list]) => [wing, [...list].sort((x, y) => natural(x.unitNumber, y.unitNumber))])
}

// One value per parking space, written once each: "P-45, P-46"
const joinSlots = (slots: ParkingSlot[], field: 'podium' | 'floor' | 'number') => Array.from(new Set(slots.map(p => p[field].trim()).filter(Boolean))).join(', ') || undefined

type Prefill = { inquiryId: string; projectId: string; unitId: string; agreementValue: number; carParking: boolean; buyerName: string; mobileNumber: string } | null

export default function NewSaleWizard({ projects, prefill = null, preselect = null, editing = null, switching = null, admin = true }: { projects: any[]; prefill?: Prefill; preselect?: { projectId: string; unitId: string } | null; editing?: EditingSale | null; switching?: SwitchingSale | null; /** Someone who may set up the project and make sales without approval */ admin?: boolean }) {
  const router = useRouter()
  const toast = useToast()
  // `editing` is a sale already made, or a new one that waits for approval (`request`); only the first has demands and payments to keep
  const request = editing?.request
  const madeSale = request ? null : editing
  const confirm = useConfirm()
  const [step, setStep] = useState(1)
  const [error, setError] = useState('')
  // Field-level errors from the Review step, keyed by field (project, unit, tenant, buyer-0-name ...). Each clears when its field is edited.
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({})
  const clearFieldError = (key: string) => setFieldErrors(prev => (key in prev ? Object.fromEntries(Object.entries(prev).filter(([k]) => k !== key)) : prev))

  // Step 1 state
  const [projectId, setProjectId] = useState(editing?.projectId ?? switching?.projectId ?? prefill?.projectId ?? preselect?.projectId ?? '')
  const selectedProject = projects.find(p => p.id === projectId)
  const unitsByWing = unitsGroupedByWing(selectedProject?.units ?? [])
  // Such a sale is sent to an administrator, whoever enters it (the server decides the same). Switching a unit is done by an administrator, directly
  const needsApproval = !!request || (!madeSale && !switching && !!selectedProject?.saleApproval)
  // The payment plan follows the sale type and the kind of unit: its default is chosen, and the user can switch to another plan
  const [planChoice, setPlanChoice] = useState('')
  // Milestone plan (chosen from the project's plans) or date-based (instalments typed here, each raised on its date)
  const savedPlanKind: PlanKind = editing?.rows.some(r => r.autoRaise && !isStandaloneCharge(r.description) && r.description !== OTHER_CHARGES_LABEL) ? 'DATED' : 'MILESTONE'
  const [planKind, setPlanKind] = useState<PlanKind>(savedPlanKind)
  const dated = planKind === 'DATED'
  const prefillProjectType = projects.find(p => p.id === (prefill?.projectId ?? preselect?.projectId))?.type
  const [saleType, setSaleType] = useState(editing?.saleType ?? switching?.saleType ?? (prefillProjectType && prefillProjectType !== 'MIXED' ? prefillProjectType : 'FRESH'))
  const [unitId, setUnitId] = useState(editing?.unitId ?? prefill?.unitId ?? preselect?.unitId ?? '')
  const chosenUnit = selectedProject?.units.find((u: { id: string }) => u.id === unitId) as { unitNumber: string; category: string; carpetAreaSqft: number; configuration: string } | undefined
  // What the buyer pays besides the price: due with the last milestone, and shown on the review step as one expandable row
  const otherCharges = chosenUnit && selectedProject
    ? computeOtherCharges(selectedProject.charges ?? [], { carpetAreaSqft: chosenUnit.carpetAreaSqft, commercial: chosenUnit.category === 'SHOP' || chosenUnit.category === 'OFFICE', configuration: chosenUnit.configuration })
    : { items: [], total: 0, gst: 0 }
  const otherPayable = round2(otherCharges.total + otherCharges.gst)
  const planCombo = chosenUnit ? { saleType: (saleType === 'REDEVELOPMENT' ? 'REDEVELOPMENT' : 'FRESH') as PlanSaleType, unitType: unitTypeOfCategory(chosenUnit.category) } : null
  const comboPlans = planCombo ? plansFor<PlanOption>(selectedProject?.paymentPlans ?? [], planCombo) : []
  const paymentPlan = comboPlans.find((p) => p.id === planChoice) ?? comboPlans[0] ?? null
  const [tenantId, setTenantId] = useState(editing?.tenantId ?? switching?.tenantId ?? '')
  const [agreementValue, setAgreementValue] = useState(editing?.agreementValue ?? prefill?.agreementValue ?? (switching ? 0 : 10000000)) // a switch: the new price has to be typed
  // The price per sq ft: worked out from the agreement value, or typed, and then the agreement value follows it (also when the unit changes)
  const [rateInput, setRateInput] = useState<number | '' | null>(null) // null = worked out
  const saleRate = chosenUnit ? ratePerSqft(agreementValue, chosenUnit, saleType) : null
  const applyRate = (rate: number | '' | null, carpetAreaSqft: number | undefined) => {
    if (rate && carpetAreaSqft) { clearFieldError('price'); setAgreementValue(priceAtRate(rate, carpetAreaSqft)) }
  }
  // What to say when the price is below the project's minimum: a warning, never a block
  const lowPrice = chosenUnit && selectedProject ? belowMinimum(selectedProject.minimumPrices, agreementValue, chosenUnit, saleType) : []
  const [bookingAmount, setBookingAmount] = useState<number | ''>(editing?.bookingAmount ?? '')
  // Car parking: how many, whether it is inside the agreement value, and where each one is
  const emptySlot = (): ParkingSlot => ({ podium: '', floor: '', number: '', choice: NO_CHOICE })
  const [parkingSlots, setParkingSlots] = useState<ParkingSlot[]>(() => {
    const had = editing ?? switching
    if (!had) return prefill?.carParking ? [emptySlot()] : []
    // The spaces the sale has: from the project's parking list when it has one, else the text that was typed
    const proj = projects.find(p => p.id === had.projectId)
    const fields: { key: string }[] = proj?.parkingFields ?? []
    return Array.from({ length: had.parkingCount }, (_, i) => {
      const slot = (proj?.parkingSlots ?? []).find((a: PickSlot) => a.id === had.parkingSlotIds[i])
      const pick = slot ? Object.fromEntries(fields.map(f => [f.key, (slot.values[f.key] ?? '').trim() || NO_VALUE])) : {}
      return { ...had.parkingTexts, choice: slot ? { pick, explicit: fields.map(f => f.key) } : NO_CHOICE }
    })
  })
  const carParkingCount = parkingSlots.length
  const parkingIncluded: boolean = selectedProject?.carParkingIncluded ?? false // a project setting
  const carParking = carParkingCount > 0
  // A project with a parking list sells from it: each space is chosen from those still free, so none is sold twice
  const availableSlots: PickSlot[] = selectedProject?.parkingSlots ?? []
  const parkingFields: { key: string; name: string }[] = selectedProject?.parkingFields ?? []
  const hasParkingList = parkingFields.length > 0
  // The space each car park points to once every detail has a value; a space chosen for one car park is not offered for another
  const slotIdOf = (slot: ParkingSlot) => pickedSlot(availableSlots, parkingFields, slot.choice.pick)?.id ?? ''
  const freeFor = (i: number) => availableSlots.filter(a => !parkingSlots.some((o, k) => k !== i && slotIdOf(o) === a.id))
  const chooseDetail = (i: number, key: string, value: string) => setParkingSlots(prev => prev.map((p, k) => (k === i ? { ...p, choice: choose(freeFor(i), parkingFields, p.choice, key, value) } : p)))
  const setParkingCount = (n: number) => setParkingSlots(prev => (n <= prev.length ? prev.slice(0, n) : [...prev, ...Array.from({ length: n - prev.length }, emptySlot)]))
  const updateSlot = (i: number, field: 'podium' | 'floor' | 'number', value: string) => setParkingSlots(prev => prev.map((p, k) => (k === i ? { ...p, [field]: value } : p)))
  const [bookingDate, setBookingDate] = useState(editing?.bookingDate ?? new Date().toISOString().split('T')[0])
  const [buyers, setBuyers] = useState<Buyer[]>(editing ? editing.buyers : switching ? switching.buyers : [prefill ? { ...emptyBuyer(), fullName: prefill.buyerName, whatsappNumber: prefill.mobileNumber } : emptyBuyer()])

  // Derived financials. GST is chosen here (0 / 5 / 12) and starts at the project's rate; stamp duty starts at the project's %
  // but can be typed as a rupee amount (then the % is worked out) or as a %
  const projectPricing: PricingConfig = selectedProject?.pricing ?? DEFAULT_PRICING
  const defaultGstRate = (GST_RATE_OPTIONS as readonly number[]).includes(projectPricing.gstRatePercent) ? projectPricing.gstRatePercent : 5
  const [gstRateChoice, setGstRateChoice] = useState<number | null>(editing?.gstRate ?? null)
  const gstRate = gstRateChoice ?? defaultGstRate
  const [stampPctInput, setStampPctInput] = useState<number | '' | null>(null) // null = the project's %
  // set when a rupee amount was typed. A sale waiting for approval that has the project's standard keeps following the price; any other saved amount stays
  const standardStampDuty = !!editing?.request && round2(editing.stampDuty) === round2(percentOf(editing.agreementValue, projectPricing.stampDutyPercent))
  const [stampAmtInput, setStampAmtInput] = useState<number | '' | null>(editing && !standardStampDuty ? editing.stampDuty : null)
  const pricing: PricingConfig = { ...projectPricing, gstRatePercent: gstRate }
  // Parking inside the agreement value adds no parking charge and no extra registration fee
  const separateParking = carParking && !parkingIncluded
  const { gst, registration: regCharges } = computeCharges(pricing, agreementValue, separateParking)
  const stampPct = stampAmtInput !== null
    ? (agreementValue > 0 ? round2(((Number(stampAmtInput) || 0) / agreementValue) * 100) : 0)
    : stampPctInput !== null ? Number(stampPctInput) || 0 : pricing.stampDutyPercent
  const stampDuty = stampAmtInput !== null ? Number(stampAmtInput) || 0 : percentOf(agreementValue, stampPct)
  const parkingCost = separateParking ? (selectedProject?.carParkingCharges ?? 0) * carParkingCount : 0

  // Step 2 state — editable payment schedule
  const [schedules, setSchedules] = useState<ScheduleRow[]>([])
  // Editing: why the sale is being changed, and whether the buyers get a revised demand letter for demands that changed
  const [reason, setReason] = useState('')
  const [reasonError, setReasonError] = useState('')
  const [sendRevised, setSendRevised] = useState(true)
  const [switchNote, setSwitchNote] = useState('')
  // Whether anything that decides the payment plan was changed: if not, the plan stays exactly as saved
  const moneyChanged = !!editing && (unitId !== editing.unitId || saleType !== editing.saleType || agreementValue !== editing.agreementValue || gstRate !== editing.gstRate
    || round2(stampDuty) !== round2(editing.stampDuty) || carParkingCount !== editing.parkingCount || (bookingAmount === '' ? 0 : Number(bookingAmount)) !== (editing.bookingAmount ?? 0))
  // Editing and nothing that sets the charges changed: the GST saved stays (a figure that was negotiated is not reset)
  const gstDue = editing && !moneyChanged ? editing.gstAmount : gst
  const totalPayable = sumRupees([agreementValue, gstDue, stampDuty, regCharges, parkingCost, otherPayable])

  // Step 3 state
  const [createdSaleId, setCreatedSaleId] = useState('')
  const [generatedDoc, setGeneratedDoc] = useState<any>(null)
  const [createdDemands, setCreatedDemands] = useState<Demands>([])
  const openLastStep = async (saleId: string) => {
    setCreatedSaleId(saleId)
    try {
      setCreatedDemands((await fetchJson(`/api/sales/${saleId}`)).data.paymentSchedules)
    } catch { /* the sale is saved: only the reminder about the payment is left out */ }
    setStep(3)
  }
  const payments = useAgreementPayments({ saleId: createdSaleId, schedules: createdDemands, active: admin, onRecorded: () => { void openLastStep(createdSaleId) } })
  // The partners named in the agreement: chosen on this step (all of them when there are no more than an agreement names)
  const agreementPartners: PartnerChoice[] = selectedProject?.partners ?? []
  const [partnerChoice, setPartnerChoice] = useState<string[] | null>(null)
  const partnerIds = partnerChoice ?? defaultPartnerIds(agreementPartners)
  const [partnerError, setPartnerError] = useState('')
  const [generating, setGenerating] = useState(false)

  // ── Buyer helpers ────────────────────────────────────────
  const [extractingKyc, setExtractingKyc] = useState<string | null>(null)
  const [kycMessage, setKycMessage] = useState<{ type: 'success' | 'error', text: string, idx: number } | null>(null)

  // A locked PDF (e-Aadhaar, e-PAN) is sent again with its password once the person has typed it
  const [passwordAsk, setPasswordAsk] = useState<{ idx: number; docType: 'PAN' | 'AADHAAR'; file: File; wrong: boolean } | null>(null)

  const [kycNames, setKycNames] = useState<{ PAN?: string; AADHAAR?: string }[]>([]) // per buyer: the name read from each document
  const [nameAsk, setNameAsk] = useState<{ idx: number; aadhaar: string; pan: string } | null>(null)

  const handleKycUpload = async (idx: number, docType: 'PAN' | 'AADHAAR', file: File, password?: string) => {
    if (!file) return
    setExtractingKyc(`${idx}-${docType}`)
    setKycMessage(null)
    try {
      const formData = new FormData()
      formData.append('file', file)
      formData.append('docType', docType)
      if (password) formData.append('password', password)
      const json = await fetchJson('/api/extract-kyc', { method: 'POST', body: formData })
      const { fullName, panNumber, aadhaarNumber, address } = json.data
      // The name read from each document is kept, so that when the two differ the person can say which one is right
      const names = { ...kycNames[idx], ...(fullName ? { [docType]: fullName as string } : {}) }
      setKycNames(prev => { const next = [...prev]; next[idx] = names; return next })
      if (names.PAN && names.AADHAAR && !namesMatch(names.PAN, names.AADHAAR)) setNameAsk({ idx, aadhaar: names.AADHAAR, pan: names.PAN })
      setBuyers(prev => prev.map((b, i) => {
        if (i !== idx) return b
        return {
          ...b,
          fullName: fullName || b.fullName,
          panNumber: panNumber || b.panNumber,
          aadhaarNumber: aadhaarNumber ? formatAadhaar(aadhaarNumber) : b.aadhaarNumber,
          address: address || b.address,
        }
      }))
      setPasswordAsk(null)
      setKycMessage({ type: 'success', text: `Successfully extracted ${docType} details!`, idx })
    } catch (err) {
      if (err instanceof ApiError && err.body.passwordRequired === true) {
        setPasswordAsk({ idx, docType, file, wrong: err.body.wrongPassword === true }) // ask for the password, then read it again
      } else {
        setPasswordAsk(null)
        setKycMessage({ type: 'error', text: errorMessage(err), idx })
      }
    } finally {
      setExtractingKyc(null)
      setTimeout(() => setKycMessage(null), 6000)
    }
  }

  const updateBuyer = (idx: number, field: keyof Buyer, val: string) => {
    clearFieldError(`buyer-${idx}-${field}`)
    setBuyers(prev => prev.map((b, i) => i === idx ? { ...b, [field]: val } : b))
  }
  const addBuyer = () => setBuyers(prev => [...prev, emptyBuyer()])
  const removeBuyer = (idx: number) => {
    setBuyers(prev => prev.filter((_, i) => i !== idx))
    setKycNames(prev => prev.filter((_, i) => i !== idx))
  }

  // ── Step 1 → 2: Build payment schedule from project milestones ──
  // The payment schedule for a plan: its milestones with the % of the agreement value due at each, adjusted for a custom
  // booking amount and for milestones already completed, plus stamp duty / registration and parking rows
  const buildSchedule = (plan: PlanOption | null): ScheduleRow[] => {
    // The milestones and percentages come from the chosen payment plan
    // The booking comes first: it is not a construction milestone and is demanded the moment the sale is created. The plan's milestones follow
    const milestones = [
      { id: '', name: BOOKING_LABEL, sequence: 0, percentOfAV: plan?.bookingPercent ?? 0, status: 'UPCOMING', isBooking: true },
      ...(plan?.items ?? []).map((i) => ({ id: i.milestoneId, name: i.name, sequence: i.sequence, percentOfAV: i.percentOfAV, status: i.status, isBooking: false })),
    ]

    // Find the possession milestone for car parking
    const possessionMilestone = milestones.find((m: any) =>
      m.name.toLowerCase().includes('possession')
    )

    const completedMilestones = milestones.filter((m: any) => m.status === 'COMPLETED')
    const latestCompleted = completedMilestones.length > 1 ? completedMilestones[completedMilestones.length - 1] : null

    let spillOverCredit = 0
    const rows: ScheduleRow[] = []

    milestones.forEach((m: any, index: number) => {
      let shouldKeep = false
      let basePrincipal = 0

      if (index === 0) {
        shouldKeep = true
        basePrincipal = (bookingAmount !== '' && Number(bookingAmount) > 0) ? Number(bookingAmount) : Math.round(agreementValue * (m.percentOfAV / 100))
        const originalFirst = Math.round(agreementValue * (m.percentOfAV / 100))
        spillOverCredit = originalFirst - basePrincipal
      } else if (latestCompleted && m.id === latestCompleted.id) {
        shouldKeep = true
        const totalCompletedPercent = completedMilestones.reduce((acc: number, curr: any) => acc + (curr.percentOfAV || 0), 0)
        // The booking is not one of the milestones, so it is counted on its own: what is due by now is the booking
        // plus the completed milestones, less the booking amount that is already being paid
        const bookingPercent = milestones[0].percentOfAV || 0
        const actualBooking = (bookingAmount !== '' && Number(bookingAmount) > 0) ? Number(bookingAmount) : Math.round(agreementValue * (bookingPercent / 100))
        const targetPrincipal = catchUpPrincipal(agreementValue, totalCompletedPercent, bookingPercent, actualBooking)
        
        if (targetPrincipal < 0) {
          basePrincipal = 0
          spillOverCredit = targetPrincipal
        } else {
          basePrincipal = targetPrincipal
          spillOverCredit = 0
        }
      } else if (m.status === 'COMPLETED' && latestCompleted) {
        shouldKeep = false
      } else if (m.percentOfAV > 0) {
        shouldKeep = true
        basePrincipal = Math.round(agreementValue * (m.percentOfAV / 100))
        
        if (spillOverCredit !== 0) {
          basePrincipal += spillOverCredit
          if (basePrincipal < 0) {
            spillOverCredit = basePrincipal
            basePrincipal = 0
          } else {
            spillOverCredit = 0
          }
        }
      }

      if (shouldKeep && (basePrincipal > 0 || index === 0)) {
        const pct = Number(((basePrincipal / agreementValue) * 100).toFixed(2))
        const gstAmt = gstOn(pricing, basePrincipal)
        rows.push({
          milestoneId: m.id,
          description: m.name,
          principalAmount: basePrincipal,
          gstAmount: gstAmt,
          isBooking: m.isBooking,
          sequence: m.sequence,
          percentOfAV: pct,
        })
      }
    })

    // Each stage is rounded to a rupee, so a price that is not a round figure (one worked out from a rate) can end a rupee or two
    // off: the last stage takes the difference
    const off = round2(agreementValue - sumRupees(rows.map(r => r.principalAmount)))
    const lastStage = rows[rows.length - 1]
    if (off !== 0 && Math.abs(off) <= rows.length && !lastStage.isBooking && lastStage.principalAmount + off > 0) {
      lastStage.principalAmount = round2(lastStage.principalAmount + off)
      lastStage.gstAmount = gstOn(pricing, lastStage.principalAmount)
    }

    // Stamp duty and registration: a row of its own with no milestone, paid at the registration office
    if (stampDuty > 0 || regCharges > 0) {
      rows.push({
        milestoneId: '',
        description: STAMP_DUTY_LABEL,
        principalAmount: stampDuty + regCharges,
        gstAmount: 0,
        sequence: 998,
      })
    }

    // Other charges: one row on the last milestone of the plan (Possession / OC), with the GST its charges carry
    if (otherCharges.total > 0) {
      const lastItem = [...(plan?.items ?? [])].sort((x, y) => x.sequence - y.sequence).pop()
      rows.push({ milestoneId: lastItem?.milestoneId ?? '', description: OTHER_CHARGES_LABEL, principalAmount: otherCharges.total, gstAmount: otherCharges.gst, sequence: 997 })
    }

    // Add car parking as a separate row if it is charged separately — NO GST on parking
    if (separateParking && parkingCost > 0) {
      rows.push({
        milestoneId: possessionMilestone?.id || '',
        description: carParkingCount > 1 ? `Car Parking (${carParkingCount} spaces)` : 'Car Parking',
        principalAmount: parkingCost,
        gstAmount: 0,
        sequence: 999,
      })
    }

    return rows
  }

  // Editing: the plan built again keeps each demand the sale already has (so its payments stay with it), never goes below what was
  // received, and keeps a demand with payments even if the plan no longer has it
  const rowsFor = (plan: PlanOption | null): ScheduleRow[] => mergeSaved(buildSchedule(plan))

  // A date-based plan: the booking (when an amount was entered), the instalments typed here, then the charges. Instalments already
  // in the list are kept as they are; the booking and the charges are worked out again from the sale's figures.
  const buildDatedSchedule = (keep: ScheduleRow[]): ScheduleRow[] => {
    const instalments = keep.filter(r => isInstalment(r) || isLockedDemand(r))
    const rows: ScheduleRow[] = []
    const booking = bookingAmount !== '' ? Number(bookingAmount) : 0
    if (booking > 0) rows.push({ milestoneId: '', description: BOOKING_LABEL, sequence: 0, principalAmount: booking, gstAmount: gstOn(pricing, booking), isBooking: true, percentOfAV: Number(((booking / agreementValue) * 100).toFixed(2)) })
    rows.push(...instalments)
    if (stampDuty > 0 || regCharges > 0) rows.push({ milestoneId: '', description: STAMP_DUTY_LABEL, principalAmount: stampDuty + regCharges, gstAmount: 0, sequence: 998 })
    if (otherCharges.total > 0) rows.push({ milestoneId: '', description: OTHER_CHARGES_LABEL, principalAmount: otherCharges.total, gstAmount: otherCharges.gst, sequence: 997 })
    if (separateParking && parkingCost > 0) rows.push({ milestoneId: '', description: carParkingCount > 1 ? `Car Parking (${carParkingCount} spaces)` : 'Car Parking', principalAmount: parkingCost, gstAmount: 0, sequence: 999 })
    return mergeSaved(rows)
  }

  // Editing: a row of the plan built again that is already a demand of the sale takes that demand's id and never goes below what was received
  const mergeSaved = (built: ScheduleRow[]): ScheduleRow[] => {
    if (!madeSale) return built
    const keptIds = new Set(built.flatMap(b => (b.id ? [b.id] : [])))
    const left = new Map(madeSale.rows.filter(r => !keptIds.has(r.id!)).map(r => [r.id!, r]))
    const out = built.map(b => {
      if (b.id) return b // an instalment of a date-based plan: already the sale's own
      const chargeLike = b.description === OTHER_CHARGES_LABEL || b.description === STAMP_DUTY_LABEL || b.description === BOOKING_LABEL || b.description.startsWith('Car Parking') // tied to the plan type, not to a milestone
      const match = [...left.values()].find(r => r.description === b.description && (chargeLike || (r.milestoneId || '') === (b.milestoneId || '')))
      if (!match) return b
      left.delete(match.id!)
      return { ...b, id: match.id, paidPrincipal: match.paidPrincipal, paidGst: match.paidGst, principalAmount: Math.max(b.principalAmount, match.paidPrincipal ?? 0), gstAmount: Math.max(b.gstAmount, match.paidGst ?? 0) }
    })
    for (const r of left.values()) if ((r.paidPrincipal ?? 0) > 0 || (r.paidGst ?? 0) > 0 || r.raised) out.push(r) // received on, or already demanded: stays with the sale
    return out
  }

  const goToStep2 = async () => {
    setError('')
    // Check everything at once, mark each wrong field red under its own message, and scroll to the first one
    const errs: Record<string, string> = {}
    if (!projectId) errs.project = 'Please select a project'
    if (!unitId) errs.unit = 'Please select a unit'
    if (switching && !(agreementValue > 0)) errs.price = 'Enter the price of the new unit'
    if (saleType === 'REDEVELOPMENT' && !tenantId) errs.tenant = 'Please link a tenant'
    buyers.forEach((b, i) => {
      if (!b.fullName.trim()) errs[`buyer-${i}-fullName`] = 'Please enter full name'
      if (validatePan(b.panNumber) || (!b.panNumber && !b.savedPan)) errs[`buyer-${i}-panNumber`] = 'Please enter valid PAN number'
      if (validateAadhaar(b.aadhaarNumber)) errs[`buyer-${i}-aadhaarNumber`] = 'Please enter valid Aadhar number'
      // Only the primary buyer needs an email and a WhatsApp number; for the others they are optional but must be valid if given
      if (validateEmail(b.email) || (i === 0 && !b.email.trim())) errs[`buyer-${i}-email`] = 'Please enter a valid email address'
      if (validatePhone(b.whatsappNumber) || (i === 0 && !(normalizePhone(b.whatsappNumber) as { value: string | null }).value)) errs[`buyer-${i}-whatsappNumber`] = PHONE_ERROR
      if (!b.address.trim()) errs[`buyer-${i}-address`] = 'Please enter the address'
    })
    if (hasParkingList) parkingSlots.forEach((slot, i) => { if (!slotIdOf(slot)) errs[`parking-${i}`] = 'Please choose the parking space' })
    setFieldErrors(errs)
    if (Object.keys(errs).length > 0) { scrollToFirstInvalid(); return }
    if (buyers.some(b => !b.aadhaarNumber.trim() && !b.savedAadhaar) && !(await confirm({ message: 'No Aadhaar card added. Do you want to proceed?', confirmLabel: 'Proceed' }))) return
    // Asked again for a sale already entered only when its price was changed, not when something else is corrected
    const priceChosen = !editing || unitId !== editing.unitId || saleType !== editing.saleType || agreementValue !== editing.agreementValue
    if (lowPrice.length > 0 && priceChosen && !(await confirm({ title: 'Below the minimum price', message: <>{lowPrice.map(p => <p key={p} className="mb-3">{p}</p>)}<p className="mb-0">Do you want to proceed?</p></>, confirmLabel: 'Proceed' }))) return
    // Editing and nothing that sets the plan changed: the plan stays as saved. Otherwise it is worked out again.
    if (editing && !moneyChanged && planKind === savedPlanKind) { setSchedules(editing.rows); setStep(2); return }
    // Date-based: the instalments typed so far stay. A project with no milestone plan for this unit can only sell on dates.
    if (dated || (!paymentPlan && !madeSale)) { setPlanKind('DATED'); setSchedules(buildDatedSchedule(schedules.length > 0 ? schedules : editing?.rows ?? [])); setStep(2); return }
    if (!paymentPlan) { setError('There is no payment plan for this sale type and unit type. Add one under Payment Plans first'); return }

    setSchedules(rowsFor(paymentPlan))
    setStep(2)
  }

  // ── Step 2: the instalments of a date-based plan ─────────
  // A plan demand that is already sent or has money received stays with the sale when the plan type is switched; it cannot be changed into a dated instalment
  const isLockedDemand = (r: ScheduleRow) => !!r.id && !r.isBooking && !r.autoRaise && !isStandaloneCharge(r.description) && r.description !== OTHER_CHARGES_LABEL && (!!r.raised || (r.paidPrincipal ?? 0) > 0 || (r.paidGst ?? 0) > 0)
  const isInstalment = (r: ScheduleRow) => !!r.autoRaise && !isStandaloneCharge(r.description) && r.description !== OTHER_CHARGES_LABEL
  const changePlanKind = (kind: PlanKind) => {
    setPlanKind(kind)
    setSchedules(kind === 'DATED' ? buildDatedSchedule(schedules.filter(isLockedDemand)) : rowsFor(paymentPlan))
  }
  // A new instalment goes after the last one, before the charges
  const addInstalment = () => setSchedules(prev => {
    const at = prev.findIndex(r => !r.isBooking && !isInstalment(r))
    const row: ScheduleRow = { milestoneId: '', description: '', principalAmount: 0, gstAmount: 0, sequence: prev.length + 1, percentOfAV: 0, autoRaise: true, raiseOn: '' }
    return at === -1 ? [...prev, row] : [...prev.slice(0, at), row, ...prev.slice(at)]
  })
  const updateInstalment = (idx: number, patch: Partial<Pick<ScheduleRow, 'description' | 'raiseOn'>>) => setSchedules(prev => prev.map((r, i) => (i === idx ? { ...r, ...patch } : r)))
  const removeInstalment = (idx: number) => setSchedules(prev => prev.filter((_, i) => i !== idx))

  // ── Step 2 schedule editing ──────────────────────────────
  const updateScheduleAmount = (idx: number, newAmt: number) => {
    setSchedules(prev => prev.map((r, i) => {
      if (i !== idx) return r
      const amount = Math.max(newAmt, r.paidPrincipal ?? 0) // not below what was already received
      const newGst = r.percentOfAV !== undefined ? Math.max(gstOn(pricing, amount), r.paidGst ?? 0) : r.gstAmount
      const newPct = r.percentOfAV !== undefined ? Number(((amount / agreementValue) * 100).toFixed(2)) : undefined
      return { ...r, principalAmount: amount, gstAmount: newGst, percentOfAV: newPct }
    }))
  }

  const updateSchedulePercent = (idx: number, newPct: number) => {
    setSchedules(prev => prev.map((r, i) => {
      if (i !== idx) return r
      const newAmt = Math.max(Math.round((newPct / 100) * agreementValue), r.paidPrincipal ?? 0) // not below what was already received
      const newGst = r.percentOfAV !== undefined ? Math.max(gstOn(pricing, newAmt), r.paidGst ?? 0) : r.gstAmount
      return { ...r, principalAmount: newAmt, gstAmount: newGst, percentOfAV: newAmt === Math.round((newPct / 100) * agreementValue) ? newPct : Number(((newAmt / agreementValue) * 100).toFixed(2)) }
    }))
  }

  // ── Step 2 → create sale + schedules ────────────────────
  const lastInstalmentDate = [...schedules].reverse().find(isInstalment)?.raiseOn
  const goToStep3 = async () => {
    setError('')
    if (madeSale && reason.trim().length < 3) { setReasonError('Say why the sale is being changed'); scrollToFirstInvalid(); return }
    setGenerating(true)
    try {
      const payload = {
        projectId,
        unitId,
        tenantId: saleType === 'REDEVELOPMENT' ? tenantId : undefined,
        saleType,
        agreementValue,
        gstRatePercent: gstRate,
        // Editing and nothing that sets the charges changed: the amounts saved stay (a figure that was negotiated is not reset)
        gstAmount: gstDue,
        stampDuty,
        registrationCharges: editing && !moneyChanged ? editing.registrationCharges : regCharges,
        carParking,
        carParkingCount,
        carParkingCharges: editing && !moneyChanged ? editing.carParkingCharges : parkingCost,
        ...(hasParkingList
          ? { parkingSlotIds: parkingSlots.map(slotIdOf) } // the server fills the agreement's parking text from the chosen spaces
          : { parkingPodiumLevel: joinSlots(parkingSlots, 'podium'), parkingFloor: joinSlots(parkingSlots, 'floor'), parkingNumber: joinSlots(parkingSlots, 'number') }),
        bookingAmount: bookingAmount !== '' ? Number(bookingAmount) : undefined,
        bookingDate,
        inquiryId: prefill?.inquiryId,
        buyers: buyers.map((b, i) => ({ id: b.id, fullName: b.fullName, panNumber: b.panNumber, aadhaarNumber: b.aadhaarNumber, address: b.address, email: b.email, receiveComms: b.receiveComms, whatsappNumber: normalizePhone(b.whatsappNumber).ok ? (normalizePhone(b.whatsappNumber) as { value: string | null }).value ?? '' : '', isPrimary: i === 0, sequence: i + 1 })),
        // On a date-based plan the other charges and the parking are raised with the last instalment
        paymentSchedules: schedules.filter(s => s.principalAmount > 0).map(s => {
          const withLast = dated && !!lastInstalmentDate && (s.description === OTHER_CHARGES_LABEL || s.description.startsWith('Car Parking'))
          return {
            id: s.id,
            milestoneId: s.milestoneId || undefined,
            isBooking: s.isBooking || undefined,
            description: s.description.trim(),
            principalAmount: s.principalAmount,
            gstAmount: s.gstAmount,
            ...(isInstalment(s) ? { autoRaise: true, raiseOn: s.raiseOn } : withLast ? { autoRaise: true, raiseOn: lastInstalmentDate } : {}),
          }
        })
      }
      if (request) {
        await fetchJson('/api/sale-requests/' + request.id, jsonRequest('PUT', { ...payload, version: request.version }))
        toast.success(admin && !request.sentBack ? 'Corrections saved' : 'Sent for approval')
        router.push('/sales/approvals/' + request.id)
        router.refresh()
        return
      }
      if (madeSale) {
        const changes: Record<string, unknown> = { ...payload, reason: reason.trim(), sendRevisedLetters: sendRevised }
        delete changes.inquiryId // the project and the buyers' details were not chosen again; the server keeps the sale's project
        delete changes.projectId
        await fetchJson('/api/sales/' + madeSale.saleId, jsonRequest('PUT', changes))
        await openLastStep(madeSale.saleId)
        return
      }
      if (switching) {
        const { data } = await fetchJson(`/api/sales/${switching.saleId}/switch`, jsonRequest('POST', { ...payload, note: switchNote.trim() || undefined }))
        toast.success(`Switched to ${chosenUnit?.unitNumber}. ${switching.unitNumber} is available again`)
        await openLastStep(data.saleId)
        return
      }
      const data = await fetchJson('/api/sales', jsonRequest('POST', payload))
      if (data.data.requestId) {
        toast.success('Sent for approval')
        router.push('/sales/approvals/' + data.data.requestId)
        router.refresh() // the menu counts it
        return
      }
      await openLastStep(data.data.id)
    } catch (err) {
      setError(errorMessage(err))
    } finally {
      setGenerating(false)
    }
  }

  // ── Step 3: Generate agreement ───────────────────────────
  const generateAgreement = async () => {
    const problem = checkAgreementPartners(agreementPartners.map((p) => p.id), partnerIds)
    setPartnerError(problem ?? '')
    if (problem) { scrollToFirstInvalid(); return }
    setGenerating(true)
    setError('')
    try {
      const docType = saleType === 'FRESH' ? 'SALE_AGREEMENT' : 'PAAA'
      const data = await fetchJson('/api/documents/generate', jsonRequest('POST', { saleId: createdSaleId, type: docType, partnerIds }))
      setGeneratedDoc(data.data)
    } catch (err) {
      setError(errorMessage(err))
    } finally {
      setGenerating(false)
    }
  }

  // ── Totals for step 2 ────────────────────────────────────
  const totalPrincipal = schedules.reduce((s, r) => s + r.principalAmount, 0)
  const totalGst = schedules.reduce((s, r) => s + r.gstAmount, 0)
  const grandTotal = totalPrincipal + totalGst

  // A date-based plan totals only the agreement value (booking and instalments); the stamp duty, other charges and parking are shown apart
  // The other charges can carry a GST rate of their own: the column is then not all at the sale's rate
  const gstLabel = schedules.some(r => r.percentOfAV === undefined && r.gstAmount > 0) ? 'GST' : `GST ${gstRate}%`
  const planGst = schedules.reduce((s, r) => s + (r.percentOfAV !== undefined ? r.gstAmount : 0), 0)
  const chargeOf = (label: string) => schedules.filter(r => r.description.startsWith(label)).reduce((s, r) => s + r.principalAmount + r.gstAmount, 0)
  const totalPercent = Number(schedules.reduce((s, r) => s + (r.percentOfAV || 0), 0).toFixed(2))
  const totalMilestoneAmount = schedules.reduce((s, r) => s + (r.percentOfAV !== undefined ? r.principalAmount : 0), 0)
  // Editing: the amounts must add up to the agreement value (within a rupee: percentages of an existing plan are rounded)
  const amountsMatch = editing ? Math.abs(totalMilestoneAmount - agreementValue) <= 1 : totalMilestoneAmount === agreementValue
  // A date-based plan: each instalment needs a name of its own, a date and an amount; the amounts must add up to the agreement value
  const instalments = schedules.filter(isInstalment)
  const names = instalments.map(r => r.description.trim().toLowerCase())
  const datedProblems = dated ? [
    instalments.length === 0 && !schedules.some(isLockedDemand) ? 'Add at least one instalment.' : '',
    instalments.some(r => !r.description.trim()) ? 'Every instalment needs a name.' : '',
    names.some((n, i) => n && names.indexOf(n) !== i) || instalments.some(r => schedules.some(o => o !== r && !isInstalment(o) && o.description.trim().toLowerCase() === r.description.trim().toLowerCase())) ? 'Each instalment needs a different name.' : '',
    instalments.some(r => !r.raiseOn || isNaN(Date.parse(r.raiseOn))) ? 'Every instalment needs a date.' : '',
    instalments.some(r => !(r.principalAmount > 0)) ? 'Every instalment needs an amount above zero.' : '',
  ].filter(Boolean) : []
  const isValidPlan = dated ? amountsMatch && datedProblems.length === 0 : editing ? amountsMatch : totalPercent === 100 && amountsMatch

  // Switching a unit: what the new unit costs, and what happens to the money, from the plan as it is on the screen
  const switchDetails = switching && {
    cost: { price: totalMilestoneAmount, gst: planGst, charges: round2(grandTotal - totalMilestoneAmount - planGst) },
    preview: previewSwitch(schedules.map(r => ({
      description: r.description, principalAmount: r.principalAmount, gstAmount: r.gstAmount,
      dueNow: !!r.isBooking || (!!r.milestoneId && !!paymentPlan?.items.some(i => i.milestoneId === r.milestoneId && i.status === 'COMPLETED')) || (!!r.raiseOn && isInstalment(r) && r.raiseOn <= new Date().toISOString().split('T')[0]),
    })), switching.paid),
  }

  // ── Render ────────────────────────────────────────────────
  return (
    <div className="max-w-xl mx-auto form-floating">
      <StepBar step={step} steps={['Sale Details', 'Payment Plan', needsApproval ? 'Approval' : 'Agreement']} />

      {request?.sentBack && request.note && <Alert variant="warning" className="mb-4" title="Sent back to be fixed">{request.note}</Alert>}

      {passwordAsk && (
        <KycPasswordModal
          docType={passwordAsk.docType}
          fileName={passwordAsk.file.name}
          wrong={passwordAsk.wrong}
          busy={extractingKyc !== null}
          onSubmit={(password) => handleKycUpload(passwordAsk.idx, passwordAsk.docType, passwordAsk.file, password)}
          onCancel={() => setPasswordAsk(null)}
        />
      )}

      {nameAsk && (
        <NameMismatchModal
          aadhaarName={nameAsk.aadhaar}
          panName={nameAsk.pan}
          onChoose={(name) => { updateBuyer(nameAsk.idx, 'fullName', name); setNameAsk(null) }}
          onCancel={() => setNameAsk(null)}
        />
      )}

      {/* ══════════════ STEP 1 ══════════════ */}
      {step === 1 && (
        <div className="card">
          {error && <Alert variant="danger" className="mb-4">{error}</Alert>}

          {/* Unit Details */}
          <h4 className="mb-5">Unit Details</h4>
          <div className="grid grid-2 gap-4 mb-4">
            <SelectField label="Project" value={projectId} required error={fieldErrors.project} disabled={!!editing || !!switching} onChange={e => {
 clearFieldError('project')
 setProjectId(e.target.value)
 setUnitId('')
 const proj = projects.find(p => p.id === e.target.value)
 if (proj) setSaleType(proj.type === 'MIXED' ? 'FRESH' : proj.type)
 setParkingSlots([])
 setGstRateChoice(null)
 setStampPctInput(null)
 setStampAmtInput(null)
 setRateInput(null)
 }}><option value="">Select project</option>{projects.map(p => <option key={p.id} value={p.id}>{p.name}</option>)}</SelectField>
            <SelectField label="Sale Type" required hint={selectedProject ? undefined : 'Select project first'} value={saleType} onChange={e => { setSaleType(e.target.value); setRateInput(null) }} disabled={!selectedProject || selectedProject.type !== 'MIXED' || !!madeSale || !!switching}><option value="FRESH">Fresh Sale</option><option value="REDEVELOPMENT">Redevelopment (PAAA)</option></SelectField>
            <div className="form-group">
              <SelectField label={switching ? 'New Unit' : 'Unit'} value={unitId} required hint={selectedProject ? undefined : 'Select project first'} error={fieldErrors.unit} disabled={!selectedProject} onChange={e => { clearFieldError('unit'); setUnitId(e.target.value); applyRate(rateInput, selectedProject?.units.find((u: { id: string }) => u.id === e.target.value)?.carpetAreaSqft) }}>
                <option value="">Select unit</option>
                {/* Grouped by wing (the unit number already says which wing), in natural order: B-601, B-602 ... B-1001. A project with no wings has nothing to group by */}
                {unitsByWing.map(([wingName, wingUnits]) => {
                  const options = wingUnits.map((u: any) => <option key={u.id} value={u.id}>{u.unitNumber} ({u.configuration})</option>)
                  return selectedProject?.singleWing && unitsByWing.length === 1
                    ? options
                    : <optgroup key={wingName} label={wingTitle(selectedProject?.singleWing, wingName)}>{options}</optgroup>
                })}
              </SelectField>
              {unitId && (() => {
                const selectedUnit = chosenUnit
                return selectedUnit ? (
                  <div className="text-muted flex gap-3 text-sm mt-2">
                    <span><Ruler /> Carpet Area: <strong>{selectedUnit.carpetAreaSqft} sqft</strong></span>
                    <span>(<strong>{(selectedUnit.carpetAreaSqft * 0.092903).toFixed(2)} sqm</strong>)</span>
                  </div>
                ) : null
              })()}
            </div>
            {saleType === 'REDEVELOPMENT' && (
              <SelectField label="Link Tenant" disabled={!!switching} value={tenantId} error={fieldErrors.tenant} onChange={e => { clearFieldError('tenant'); setTenantId(e.target.value) }} required><option value="">Select tenant</option>{selectedProject?.tenants.map((t: any) => (
 <option key={t.id} value={t.id}>{t.name} (Old: {t.oldFlatNumber})</option>
 ))}</SelectField>
            )}
          </div>

          <div className="divider" />

          {/* Buyers */}
          <div className="flex justify-between items-center mb-3">
            <h4 className="m-0">Buyer Details</h4>
            <Button type="button" variant="ghost" size="sm" onClick={addBuyer}><Plus /> Add Co-owner</Button>
          </div>
          {buyers.map((buyer, idx) => (
            <div key={idx} className="panel mb-4 relative">
              <div className="flex justify-between items-center mb-3">
                <span className="font-semibold text-base text-secondary">
                  {idx === 0 ? <><User /> Primary Buyer</> : <><Users /> Co-owner {idx + 1}</>}
                </span>
                {idx > 0 && (
                  <Button variant="danger" size="sm" onClick={() => removeBuyer(idx)}>
                    Remove
                  </Button>
                )}
              </div>

              {/* KYC Auto-fill Section */}
              <div className="flex gap-3 mb-4 p-3 items-center wrap card-flat">
                <span className="text-base font-medium text-secondary flex items-center gap-2">
                  <ScanText /> Auto-fill via KYC
                  {extractingKyc?.startsWith(`${idx}-`) && <span className="text-brand"> (Extracting...)</span>}
                </span>
                <label className="btn btn-ghost btn-sm file-btn">
                  Upload PAN
                  <input type="file" hidden accept="image/*,application/pdf" onChange={(e) => {
                    const file = e.target.files?.[0]
                    if (file) handleKycUpload(idx, 'PAN', file)
                    e.target.value = '' // reset
                  }} />
                </label>
                <label className="btn btn-ghost btn-sm file-btn">
                  Upload Aadhaar
                  <input type="file" hidden accept="image/*,application/pdf" onChange={(e) => {
                    const file = e.target.files?.[0]
                    if (file) handleKycUpload(idx, 'AADHAAR', file)
                    e.target.value = '' // reset
                  }} />
                </label>
                {kycMessage?.idx === idx && (
                  <div className={`w-full mt-1 text-sm ${kycMessage.type === 'success' ? 'text-success' : 'text-danger'}`} role={kycMessage.type === 'success' ? 'status' : 'alert'}>
                    {kycMessage.type === 'success' ? <CircleCheck aria-hidden="true" /> : <CircleX aria-hidden="true" />} {kycMessage.text}
                  </div>
                )}
              </div>

              <div className="grid grid-2 gap-4 mb-3">
                <TextField label="Full Name" value={buyer.fullName} required error={fieldErrors[`buyer-${idx}-fullName`]} onChange={e => updateBuyer(idx, 'fullName', e.target.value)} placeholder="John Doe" />
                <TextField
                  label="PAN number"
                  required={!buyer.savedPan}
                  hint={buyer.savedPan ? 'Saved: ' + buyer.savedPan + '. Leave empty to keep it' : undefined}
                  value={buyer.panNumber}
                  onChange={e => updateBuyer(idx, 'panNumber', e.target.value.toUpperCase().replace(/[^A-Z0-9]/g, ''))}
                  placeholder="ABCDE1234F"
                  maxLength={10}
                  autoCapitalize="characters"
                  error={fieldErrors[`buyer-${idx}-panNumber`] ?? (buyer.panNumber ? validatePan(buyer.panNumber) || undefined : undefined)}
                />
                <TextField
                  label="Aadhaar number"
                  hint={buyer.savedAadhaar ? 'Saved: ' + buyer.savedAadhaar + '. Leave empty to keep it' : undefined}
                  value={buyer.aadhaarNumber}
                  onChange={e => updateBuyer(idx, 'aadhaarNumber', formatAadhaar(e.target.value))}
                  placeholder="XXXX XXXX XXXX"
                  maxLength={14}
                  inputMode="numeric"
                  error={fieldErrors[`buyer-${idx}-aadhaarNumber`] ?? (buyer.aadhaarNumber ? validateAadhaar(buyer.aadhaarNumber) || undefined : undefined)}
                />
                <TextField
                  label="Email"
                  required={idx === 0}
                  type="email"
                  value={buyer.email}
                  onChange={e => updateBuyer(idx, 'email', e.target.value)}
                  placeholder="john@example.com"
                  error={fieldErrors[`buyer-${idx}-email`] ?? (buyer.email ? validateEmail(buyer.email) || undefined : undefined)}
                />
                <PhoneField label="WhatsApp" required={idx === 0} value={buyer.whatsappNumber} onValueChange={v => updateBuyer(idx, 'whatsappNumber', v)} error={fieldErrors[`buyer-${idx}-whatsappNumber`] ?? (validatePhone(buyer.whatsappNumber) || undefined)} />
              </div>
              <TextareaField label="Address" required rows={2} value={buyer.address} error={fieldErrors[`buyer-${idx}-address`]} onChange={e => updateBuyer(idx, 'address', e.target.value)} />
            </div>
          ))}

          <div className="divider" />

          {/* Financials */}
          <h4 className="mb-5">Financials</h4>
          <div className="grid grid-2 gap-4 mb-4">
            <TextField label="Agreement Value (₹)" required type="number" min={100000} step={1000} value={switching ? agreementValue || '' : agreementValue} error={fieldErrors.price} hint={amountInWords(agreementValue) || (switching ? `${switching.unitNumber} was sold for ${fmt(switching.cost.price)}` : undefined)} onChange={e => { clearFieldError('price'); setAgreementValue(Number(e.target.value)); setRateInput(null) }} />
            <TextField
              label="Rate (₹ per sq ft)"
              type="number"
              inputMode="decimal"
              min={0}
              step={0.01}
              value={rateInput ?? saleRate ?? ''}
              disabled={!chosenUnit || saleType === 'REDEVELOPMENT'}
              hint={saleType === 'REDEVELOPMENT' ? 'Not for a redevelopment sale: its price is only for the extra area' : chosenUnit ? `On ${formatNumber(chosenUnit.carpetAreaSqft)} sq ft carpet. Type a rate and the agreement value follows` : 'Select unit first'}
              onChange={e => { const rate = e.target.value === '' ? '' : Number(e.target.value); setRateInput(rate); applyRate(rate, chosenUnit?.carpetAreaSqft) }}
              onBlur={() => { if (!rateInput) setRateInput(null) }}
            />
          </div>
          {lowPrice.length > 0 && (
            <Alert variant="warning" className="mb-4" title="Below the minimum price">{lowPrice.map(p => <div key={p}>{p}</div>)}</Alert>
          )}
          <div className="grid grid-2 gap-4 mb-4">
            <SelectField label="GST (%)" value={String(gstRate)} onChange={e => setGstRateChoice(Number(e.target.value))}>
              {GST_RATE_OPTIONS.map(r => <option key={r} value={r}>{r}%</option>)}
            </SelectField>
            <TextField label="GST Amount (₹)" readOnly value={formatNumber(gstDue)} hint={amountInWords(gstDue)} />
            <TextField
              label="Stamp Duty (%)"
              hint="Starts at the project rate. Change the % or the amount"
              type="number"
              min={0}
              step={0.01}
              value={stampAmtInput !== null ? stampPct : (stampPctInput !== null ? stampPctInput : stampPct)}
              onChange={e => { setStampAmtInput(null); setStampPctInput(e.target.value === '' ? '' : Number(e.target.value)) }}
            />
            <TextField
              label="Stamp Duty Amount (₹)"
              type="number"
              min={0}
              value={stampAmtInput !== null ? stampAmtInput : stampDuty}
              hint={amountInWords(stampDuty)}
              onChange={e => setStampAmtInput(e.target.value === '' ? '' : Number(e.target.value))}
            />
            <TextField label="Booking Amount (₹)" type="number" placeholder="Leave blank to use default %" value={bookingAmount} hint={amountInWords(bookingAmount)} onChange={e => setBookingAmount(e.target.value ? Number(e.target.value) : '')} />
            <TextField label="Booking Date" required type="date" value={bookingDate} onChange={e => setBookingDate(e.target.value)} />
          </div>
          {unitId && comboPlans.length === 0 && planCombo && (
            <Alert variant="warning" className="mb-4" title={`No payment plan for ${SALE_TYPE_LABEL[planCombo.saleType]} · ${UNIT_TYPE_LABEL[planCombo.unitType]}`}>
              {admin
                ? <>Add one under <Link href={`/projects/${projectId}/payment-plan`} className="text-brand">Payment Plans</Link> before creating this sale.</>
                : 'Ask an administrator to add one, or enter the instalments by date on the next step.'}
            </Alert>
          )}

          {/* Car parking */}
          <h4 className="mb-5">Car Parking</h4>
          <div className="mb-4">
            <Stepper label="Number of car parkings" value={carParkingCount} onChange={setParkingCount} max={10} disabled={!selectedProject} hint={selectedProject ? undefined : 'Select project first'} />
          </div>
          {carParking && (
            <div className="mb-5">
              {separateParking && selectedProject && (
                <p className="mb-3 text-base text-muted">
                  {carParkingCount} × <strong>{fmt(selectedProject.carParkingCharges)}</strong> = <strong>{fmt(parkingCost)}</strong>, plus extra registration <strong>{fmt(pricing.regParkingCharges)}</strong>
                </p>
              )}
              {parkingIncluded && <p className="mb-3 text-base text-muted">Parking is included in the agreement value for this project, so no parking amount is added to this sale.</p>}
              {hasParkingList && carParkingCount > availableSlots.length && (
                <Alert variant="warning" className="mb-3">Only {availableSlots.length} parking {availableSlots.length === 1 ? 'space is' : 'spaces are'} available in this project</Alert>
              )}
              {parkingSlots.map((slot, i) => hasParkingList ? (
                <div key={i} className="panel mb-4">
                  {carParkingCount > 1 && <div className="font-semibold mb-2">Parking {i + 1}</div>}
                  <div className="grid grid-3 gap-3">
                    {parkingFields.map((f, fi) => {
                      const fit = freeFor(i)
                      const last = fi === parkingFields.length - 1
                      return (
                        <SelectField
                          key={f.key}
                          label={f.name}
                          required
                          value={slot.choice.pick[f.key] ?? ''}
                          error={last ? fieldErrors[`parking-${i}`] : undefined}
                          onChange={e => { chooseDetail(i, f.key, e.target.value); clearFieldError(`parking-${i}`) }}
                          wrapperClassName="mb-0"
                        >
                          <option value="">Choose {f.name.toLowerCase()}</option>
                          {valuesFor(fit, explicitPick(slot.choice), f.key).map(v => {
                            // The last detail (the number) also says what kind of space it is
                            const type = last ? typesFitting(fit, { ...explicitPick(slot.choice), [f.key]: v }) : ''
                            return <option key={v} value={v}>{pickText(v)}{type ? ` · ${type}` : ''}</option>
                          })}
                        </SelectField>
                      )
                    })}
                  </div>
                </div>
              ) : (
                <div key={i} className="grid grid-3 gap-4 mb-4">
                  <TextField label={carParkingCount > 1 ? `Parking ${i + 1}: podium level` : 'Podium Floor Level'} value={slot.podium} onChange={e => updateSlot(i, 'podium', e.target.value)} placeholder="e.g. Podium 1" />
                  <TextField label="Floor" value={slot.floor} onChange={e => updateSlot(i, 'floor', e.target.value)} placeholder="e.g. Ground" />
                  <TextField label="Parking No." value={slot.number} onChange={e => updateSlot(i, 'number', e.target.value)} placeholder="e.g. P-45" />
                </div>
              ))}
            </div>
          )}

          {/* Cost summary */}
          <div className="panel mb-6">
            <div className="font-semibold text-base mb-3">Estimated Costs</div>
            {/* The amounts in words are under the boxes above; here only the total has them, so the figures line up */}
            <div className="kv-list">
              {[
                ['Agreement Value', agreementValue],
                [`GST (${gstRate}%)`, gstDue],
                [`Stamp Duty (${stampPct}%)`, stampDuty],
                [`Registration${separateParking ? ' (incl. parking)' : ''}`, regCharges],
                ...(separateParking ? [[`Car Parking (${carParkingCount})`, parkingCost]] : []),
                ...(otherCharges.total > 0 ? [[`Other Charges${otherCharges.gst > 0 ? ' with GST' : ''} (due with the last milestone)`, otherPayable]] : []),
              ].map(([label, amount]) => (
                <div key={String(label)} className="kv-row"><span className="kv-label">{label}</span><span className="kv-value nowrap">{fmt(Number(amount))}</span></div>
              ))}
              <div className="kv-row kv-row-total"><span className="kv-label">Total Payable</span><span className="kv-value nowrap">{fmt(totalPayable)}</span></div>
            </div>
            <AmountInWords value={totalPayable} className="text-right" />
          </div>

          <div className="flex justify-end">
            <Button type="button" variant="primary" onClick={goToStep2} disabled={!selectedProject}>
              Review Payment Plan <ArrowRight />
            </Button>
          </div>
        </div>
      )}

      {/* ══════════════ STEP 2 ══════════════ */}
      {step === 2 && (
        <div className="card">
          <div className="card-header">
            <span className="card-title card-title-lg">Payment Plan</span>
            <Button variant="ghost" size="sm" onClick={() => setStep(1)}><ArrowLeft /> Back</Button>
          </div>
          {error && <Alert variant="danger" className="mb-4">{error}</Alert>}
          <p className="text-base text-muted mb-5">
            {request
              ? 'This is the payment plan as it was entered. If you changed the price, the unit or the charges, the amounts below are worked out again from the payment plan: check them before saving.'
              : madeSale
              ? 'These are the demands of the sale. A demand that has had payments cannot be made smaller than what was received. If you changed the price, the unit or the charges, the amounts below are worked out again from the payment plan: check them before saving.'
              : dated
                ? `Add the instalments of this sale with the date each is due to be raised. On that date the demand letter is sent to the buyers and its due date is the project's due days later. A date that is today or already past is due straight away, when ${needsApproval ? 'the sale is approved' : 'you save'}. The amounts must add up to the Agreement Value.`
                : "Review the milestone-based payment schedule below. Amounts are pre-calculated from the project's payment plan and your Agreement Value. You may adjust them before confirming."}
          </p>

          {(
            <div className="mb-5">
              <SelectField label="Plan type" required value={planKind} onChange={e => changePlanKind(e.target.value as PlanKind)}
                hint={comboPlans.length === 0 ? 'This project has no milestone plan for this sale and unit type' : madeSale ? 'Switching keeps every demand already sent or paid on; the others are replaced. Check that the amounts add up to the agreement value' : 'Milestone plans follow the construction; a date-based plan follows dates you enter'}>
                <option value="MILESTONE" disabled={comboPlans.length === 0}>Construction milestones</option>
                <option value="DATED">Date-based</option>
              </SelectField>
            </div>
          )}

          {!dated && <div className="mb-5">
            <SelectField
              label="Payment Plan"
              required
              value={paymentPlan?.id ?? ''}
              hint={paymentPlan ? `${schemeOf(paymentPlan.items.map((i) => i.percentOfAV))}${planCombo ? ` · ${comboLabel(planCombo)}` : ''}${paymentPlan.isDefault ? ' · default' : ''}. Changing the plan recalculates the schedule below` : undefined}
              onChange={e => { setPlanChoice(e.target.value); setSchedules(rowsFor(comboPlans.find((p) => p.id === e.target.value) ?? null)) }}
            >
              {comboPlans.map((p) => <option key={p.id} value={p.id}>{p.name}{p.isDefault ? ' (default)' : ''}</option>)}
            </SelectField>
          </div>}

          <div className="mb-4"><Table flush stack>
              <thead>
                <tr>
                  <th>{dated ? 'Sr. No' : '#'}</th>
                  <th>{dated ? 'Particular' : 'Milestone'}</th>
                  {dated ? <th>Date (demand sent)</th> : <th className="text-right" title="% of the agreement value">%</th>}
                  <th className="text-right">{dated ? 'Value (₹)' : 'Amount (₹)'}</th>
                  {dated && <th className="text-right" title="% of the agreement value, worked out from the value">% of AV</th>}
                  <th className="text-right">{gstLabel} (₹)</th>
                  {!dated && <th className="text-right">Total (₹)</th>}
                  {dated && <th aria-label="Remove" />}
                </tr>
              </thead>
              <tbody>
                {schedules.map((row, idx) => {
                  const rowTotal = row.principalAmount + row.gstAmount
                  if (dated) {
                    const instalment = isInstalment(row)
                    const received = (row.paidPrincipal ?? 0) > 0
                    return (
                      <tr key={idx}>
                        <Td label="Sr. No" className="text-muted text-sm">{idx + 1}</Td>
                        <Td label="Particular">
                          {instalment
                            ? <Textarea rows={2} className="particular-input" aria-label={`Instalment ${idx + 1} particular`} value={row.description} maxLength={200} placeholder="e.g. 12 Month From Demolition" onChange={e => updateInstalment(idx, { description: e.target.value.replace(/\n/g, ' ') })} />
                            : <div className="font-medium">{row.description}</div>}
                          {received && <div className="text-xs text-muted">{fmt(row.paidPrincipal ?? 0)} already received: it cannot be made smaller</div>}
                          {row.description === OTHER_CHARGES_LABEL && (
                            <details className="charge-details">
                              <summary>Raised with the last instalment · {otherCharges.items.length} {otherCharges.items.length === 1 ? 'charge' : 'charges'}</summary>
                              <ul className="charge-list">
                                {otherCharges.items.map((c, k) => (
                                  <li key={k}><span>{c.name}</span><span className="nowrap">{c.text}</span></li>
                                ))}
                              </ul>
                            </details>
                          )}
                        </Td>
                        <Td label="Date (demand sent)">
                          {instalment
                            ? <Input small type="date" className="date-input" aria-label={`Instalment ${idx + 1} date`} value={row.raiseOn ?? ''} disabled={row.raised} onChange={e => updateInstalment(idx, { raiseOn: e.target.value })} />
                            : <span className="text-muted text-sm">{isLockedDemand(row) ? (row.raised ? 'Demand already sent' : 'Has payments: stays') : row.isBooking ? 'With the sale' : row.description === STAMP_DUTY_LABEL ? OFFLINE_CHARGE_SHORT_NOTE : 'With the last instalment'}</span>}
                          {instalment && row.raised && <div className="text-xs text-muted">Demand already sent</div>}
                        </Td>
                        <Td label="Value (₹)" className="text-right">
                          {instalment
                            ? <Input small type="number" inputMode="decimal" aria-label={`Instalment ${idx + 1} value`} className="value-input text-right" value={row.principalAmount || ''} onChange={e => updateScheduleAmount(idx, Number(e.target.value) || 0)} />
                            : <span className="font-medium">{fmt(row.principalAmount)}</span>}
                        </Td>
                        <Td label="% of AV" className="text-right text-muted">
                          {row.percentOfAV !== undefined && agreementValue > 0 ? `${Number(((row.principalAmount / agreementValue) * 100).toFixed(2))}%` : <span className="text-muted text-sm">—</span>}
                        </Td>
                        <Td label={`${gstLabel} (₹)`} className="text-right text-muted">
                          {row.gstAmount > 0 ? fmt(row.gstAmount) : <span className="text-muted text-sm">—</span>}
                        </Td>
                        <Td label="">
                          {instalment && !received && !row.raised && <Button type="button" variant="ghost" size="sm" onClick={() => removeInstalment(idx)} aria-label={`Remove instalment ${idx + 1}`} title="Remove"><X aria-hidden="true" /></Button>}
                        </Td>
                      </tr>
                    )
                  }
                  return (
                    <tr key={idx}>
                      <Td label="#" className="text-muted text-sm">{idx + 1}</Td>
                      <Td label="Milestone">
                        <div className="font-medium">{row.description}</div>
                        {(row.paidPrincipal ?? 0) > 0 && <div className="text-xs text-muted">{fmt(row.paidPrincipal ?? 0)} already received: it cannot be made smaller</div>}
                        {row.description === OTHER_CHARGES_LABEL && (
                          <details className="charge-details">
                            <summary>Due with the last milestone · {otherCharges.items.length} {otherCharges.items.length === 1 ? 'charge' : 'charges'}</summary>
                            <ul className="charge-list">
                              {otherCharges.items.map((c, k) => (
                                <li key={k}><span>{c.name}</span><span className="nowrap">{c.text}</span></li>
                              ))}
                            </ul>
                          </details>
                        )}
                        {row.percentOfAV === undefined && row.description !== OTHER_CHARGES_LABEL && (
                          <div className="text-xs text-muted">{row.description === STAMP_DUTY_LABEL ? `Not a milestone. ${OFFLINE_CHARGE_SHORT_NOTE}` : 'Excluded from milestone %'}</div>
                        )}
                      </Td>
                      <Td label="% of agreement value" className="text-right">
                        {row.percentOfAV !== undefined ? (
                          <div className="flex items-center justify-end gap-1">
                            <Input
                              small
                              type="number"
                              inputMode="decimal"
                              aria-label={`Milestone ${idx + 1} percentage`}
                              className="num-input text-right"
                              value={row.percentOfAV}
                              onChange={e => updateSchedulePercent(idx, Number(e.target.value) || 0)}
                            />
                            <span className="text-muted">%</span>
                          </div>
                        ) : (
                          <span className="text-muted">—</span>
                        )}
                      </Td>
                      <Td label="Amount (₹)" className="text-right">
                        {row.description === OTHER_CHARGES_LABEL ? <span className="font-medium">{fmt(row.principalAmount)}</span> : <Input
                          small
                          type="number"
                          inputMode="decimal"
                          aria-label={`Milestone ${idx + 1} amount`}
                          className="amount-input text-right"
                          value={row.principalAmount}
                          onChange={e => updateScheduleAmount(idx, Number(e.target.value) || 0)}
                        />}
                      </Td>
                      <Td label={`${gstLabel} (₹)`} className="text-right text-muted">
                        {row.gstAmount > 0 ? fmt(row.gstAmount) : <span className="text-muted text-sm">—</span>}
                      </Td>
                      <Td label="Total (₹)" className="text-right font-semibold">{fmt(rowTotal)}</Td>
                    </tr>
                  )
                })}
              </tbody>
              <tfoot>
                <tr className="font-bold">
                  <Td label="" colSpan={3} className="text-right pt-3">TOTALS</Td>
                  <Td label="Amount (₹)" className="text-right pt-3">{fmt(dated ? totalMilestoneAmount : totalPrincipal)}</Td>
                  {dated && <Td label="% of AV" className="text-right pt-3">{agreementValue > 0 ? Number(((totalMilestoneAmount / agreementValue) * 100).toFixed(2)) : 0}%</Td>}
                  <Td label={`${gstLabel} (₹)`} className="text-right pt-3">{fmt(dated ? planGst : totalGst)}</Td>
                  {dated ? <Td label=""> </Td> : <Td label="Total (₹)" className="text-right pt-3 text-brand text-md">{fmt(grandTotal)}</Td>}
                </tr>
              </tfoot>
          </Table></div>

          {dated && (
            <div className="mb-4 flex items-center justify-between gap-3">
              <Button type="button" variant="secondary" size="sm" onClick={addInstalment}><Plus /> Add instalment</Button>
              <span className={amountsMatch ? 'text-sm text-muted' : 'text-sm text-danger'}>Left to allocate: {fmt(agreementValue - totalMilestoneAmount)}</span>
            </div>
          )}

          {/* The totals in words, one per line at full width: a narrow column cannot hold them without running into its neighbour */}
          <dl className="totals-words">
            {(dated
              ? [['Total agreement value', totalMilestoneAmount], [`GST ${gstRate}%`, planGst], ['Stamp duty and registration', chargeOf(STAMP_DUTY_LABEL)], ['Other charges', chargeOf(OTHER_CHARGES_LABEL) + chargeOf('Car Parking')], ['Grand total', grandTotal]] as const
              : [['Amount', totalPrincipal], [gstLabel, totalGst], ['Total', grandTotal]] as const
            ).filter(([label, value]) => dated ? value > 0 || label === 'Total agreement value' : true).map(([label, value]) => amountInWords(value) && (
              <div key={label}><dt>{label}</dt><dd>{fmt(value)} <span className="text-muted">· {amountInWords(value)}</span></dd></div>
            ))}
          </dl>

          {!isValidPlan && (
            <Alert variant="danger" noScroll className="mb-4" title={dated && amountsMatch ? 'The date-based payment plan needs your attention' : `The ${dated ? 'date-based' : 'milestone'} payment plan does not match the agreement value (${fmt(agreementValue)})`}>
              <ul className="mt-2 pl-5 mb-0">
                {datedProblems.map(p => <li key={p}>{p}</li>)}
                {!dated && totalPercent !== 100 && <li>The percentages total {totalPercent}%. They must total exactly 100%.</li>}
                {!amountsMatch && <li>The {dated ? 'instalment' : 'milestone'} amounts total {fmt(totalMilestoneAmount)}. They must total exactly {fmt(agreementValue)}.</li>}
              </ul>
            </Alert>
          )}

          {needsApproval && !request && (
            <Alert variant="info" className="mb-4">New sales of {selectedProject?.name} are checked by an administrator first. The unit is on hold until then, and nothing is sent to the buyers.</Alert>
          )}

          {switching && switchDetails && (
            <>
              <SwitchSummary from={switching} unitNumber={chosenUnit?.unitNumber ?? 'the new unit'} cost={switchDetails.cost} preview={switchDetails.preview} />
              <Alert variant="info" className="mb-4">
                When you confirm, the sale of {switching.unitNumber} is closed and kept on record, {switching.unitNumber} is available again, and a new sale is made for {chosenUnit?.unitNumber}. Nothing is sent to the buyers until you turn communication on.
              </Alert>
              <div className="mb-4"><TextareaField label="Note" rows={2} maxLength={500} value={switchNote} onChange={e => setSwitchNote(e.target.value)} placeholder="Optional, e.g. Family needs a bigger flat" /></div>
            </>
          )}

          {madeSale && (
            <div className="panel mb-4 flex dir-col gap-3">
              <TextField label="Why is the sale being changed?" required value={reason} error={reasonError || undefined} onChange={e => { setReason(e.target.value); setReasonError('') }} placeholder="e.g. Agreement value entered wrongly" hint="Kept in the audit log" />
              {madeSale.commsEnabled
                ? <CheckboxField label="Send each buyer a revised demand letter for the demands that changed" hint="Only for demands already raised that still have something to pay" checked={sendRevised} onChange={e => setSendRevised(e.target.checked)} />
                : <p className="text-sm text-muted m-0">Communication is off for this sale, so no revised letters are sent. They go out, made from the saved amounts, when communication is turned on.</p>}
            </div>
          )}

          <div className="flex justify-end gap-3">
            <Button type="button" variant="secondary" onClick={() => setStep(1)}><ArrowLeft /> Back</Button>
            <Button type="button" variant="primary" onClick={goToStep3} disabled={generating || !isValidPlan}>
              {request
                ? generating ? 'Saving...' : admin && !request.sentBack ? 'Save corrections' : 'Send for approval'
                : needsApproval
                ? generating ? 'Sending...' : 'Send for approval'
                : generating ? (madeSale ? 'Saving...' : switching ? 'Switching...' : 'Creating Sale...') : madeSale ? 'Save changes' : switching ? `Switch to ${chosenUnit?.unitNumber ?? 'the new unit'}` : <>Confirm &amp; Continue <ArrowRight /></>}
            </Button>
          </div>
        </div>
      )}

      {/* ══════════════ STEP 3 ══════════════ */}
      {step === 3 && payments.dialogs}
      {step === 3 && (
        <div className="card">
          <div className="card-header">
            <span className="card-title card-title-lg">Generate Agreement</span>
          </div>
          {error && <Alert variant="danger" className="mb-4">{error}</Alert>}

          {!generatedDoc ? (
            <div className="centered-panel">
              <div className="big-icon mb-4" aria-hidden="true"><PartyPopper /></div>
              <h2 className="mb-2">{editing ? 'Sale Updated' : switching ? `Switched to ${chosenUnit?.unitNumber}` : 'Sale Created Successfully!'}</h2>
              <p className="text-muted mb-8">
                {editing
                  ? 'The changes are saved. The agreement made earlier does not change: generate it again if it should show the new details.'
                  : switching
                  ? `The payments are on the new sale, and ${switching.unitNumber} is available again. Now generate the agreement for the new unit: it lists the payments that moved across.`
                  : `The sale has been recorded with all ${schedules.length} payment milestones. Now generate the agreement document.`}
              </p>
              {payments.notice && <div className="mb-6">{payments.notice}</div>}
              <AgreementPartnerPicker partners={agreementPartners} value={partnerIds} error={partnerError} onChange={(ids) => { setPartnerError(''); setPartnerChoice(ids) }} />
              <Button
                type="button"
                size="lg" variant="primary"
                onClick={() => payments.beforeAgreement(generateAgreement)}
                loading={generating}
              >
                {generating ? 'Generating...' : <><FileText /> {saleType === 'FRESH' ? 'Generate Sale Agreement (DOCX)' : 'Generate PAAA (DOCX)'}</>}
              </Button>
              <div className="mt-4">
                <Button type="button" variant="ghost" onClick={() => router.push(`/sales/${createdSaleId}`)}>
                  {editing ? 'Go to Sale' : 'Skip — Go to Sale'} <ArrowRight />
                </Button>
              </div>
            </div>
          ) : (
            <div className="centered-panel">
              <div className="big-icon mb-4" aria-hidden="true"><FileCheck /></div>
              <h2 className="mb-2">Agreement Generated!</h2>
              <p className="text-muted mb-8">
                Your {saleType === 'FRESH' ? 'Sale Agreement' : 'PAAA'} has been generated and saved.
              </p>

              <div className="flex gap-4 justify-center wrap">
                {/* Preview in browser — opens the file URL in our docx-preview page */}
                <Button
                  type="button"
                  onClick={() => window.open(`/documents/preview?url=${encodeURIComponent(generatedDoc.fileUrl)}`, '_blank')}
                  variant="secondary"
                  size="lg"
                >
                  <Eye /> Preview in Browser
                </Button>

                {/* Download */}
                <a
                  href={`${generatedDoc.fileUrl}?download=1`}
                  download
                  className="btn btn-primary btn-lg"
                >
                  <Download /> Download Word File
                </a>
              </div>

              <div className="mt-6 flex gap-3 justify-center">
                <Button type="button" variant="ghost" onClick={() => router.push(`/sales/${createdSaleId}`)}>
                  Go to Sale Details <ArrowRight />
                </Button>
                <Button type="button" variant="ghost" onClick={() => router.push(`/sales/${createdSaleId}/documents`)}>
                  Go to Documents <ArrowRight />
                </Button>
              </div>
            </div>
          )}
        </div>
      )}
    </div>
  )
}
