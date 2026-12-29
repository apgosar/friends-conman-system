import type { ReactNode } from 'react'
import { cn } from './cn'
import {
  BUYER_PROOF_STATUS, BUYER_SALE_STATUS, BUYER_SCHEDULE_STATUS, COMM_STATUS, DOCUMENT_STATUS, KYC_STATUS, LEDGER_ENTRY_KIND, MILESTONE_STATUS, PARKING_STATUS, PAYMENT_PROOF_STATUS, PROJECT_STATUS, PROJECT_TYPE, SALE_REQUEST_STATUS, SALE_STATUS, SCHEDULE_STATUS, UNIT_STATUS, UPDATE_STATUS,
  type StatusStyle,
} from '@/lib/status'

export type BadgeVariant = 'primary' | 'success' | 'warning' | 'danger' | 'info' | 'orange' | 'muted'

export function Badge({ variant = 'muted', children, className, title }: { variant?: BadgeVariant; children: ReactNode; className?: string; title?: string }) {
  return <span className={cn('badge', `badge-${variant}`, className)} title={title}>{children}</span>
}

const REGISTRIES = {
  unit: UNIT_STATUS,
  sale: SALE_STATUS,
  saleRequest: SALE_REQUEST_STATUS,
  schedule: SCHEDULE_STATUS,
  buyerSale: BUYER_SALE_STATUS,
  buyerSchedule: BUYER_SCHEDULE_STATUS,
  proof: PAYMENT_PROOF_STATUS,
  buyerProof: BUYER_PROOF_STATUS,
  comm: COMM_STATUS,
  document: DOCUMENT_STATUS,
  ledger: LEDGER_ENTRY_KIND,
  milestone: MILESTONE_STATUS,
  parking: PARKING_STATUS,
  kyc: KYC_STATUS,
  project: PROJECT_STATUS,
  projectType: PROJECT_TYPE,
  update: UPDATE_STATUS,
} as const satisfies Record<string, Record<string, StatusStyle>>

const humanize = (s: string) => s.replace(/_/g, ' ').toLowerCase().replace(/\b\w/g, (c) => c.toUpperCase())

/** A status shown the same way on every screen: label and colour come from lib/status.ts, never from the caller. */
export function StatusBadge({ kind, status, className }: { kind: keyof typeof REGISTRIES; status: string; className?: string }) {
  const style = (REGISTRIES[kind] as Record<string, StatusStyle>)[status]
  return <span className={cn('badge', style?.badge ?? 'badge-muted', className)}>{style?.label ?? humanize(status)}</span>
}
