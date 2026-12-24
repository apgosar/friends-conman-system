'use client'

import { useState, type ReactNode } from 'react'
import { Tabs } from '@/components/ui'

type Tab = 'details' | 'charges' | 'interest' | 'parking' | 'elevation' | 'bank'

/**
 * The edit project screen in tabs: the project's details, its other charges, interest settings, parking, proposed building render, and (for a Super Admin) the bank
 * accounts buyers pay into.
 * All stay on the page (the ones not shown are only hidden), so what was typed in one is not lost when another is opened.
 */
export default function EditProjectTabs({
  details,
  charges,
  interest,
  parking,
  elevation,
  bank,
}: {
  details: ReactNode
  charges: ReactNode
  interest: ReactNode
  parking: ReactNode
  elevation: ReactNode
  /** Only for a Super Admin: without it the tab is not there */
  bank?: ReactNode
}) {
  const [tab, setTab] = useState<Tab>('details')
  return (
    <div className="max-w-lg mx-auto">
      <Tabs<Tab>
        label="Edit project sections"
        active={tab}
        onChange={setTab}
        items={[
          { id: 'details', label: 'Project details' },
          { id: 'charges', label: 'Other charges' },
          { id: 'interest', label: 'Interest' },
          { id: 'parking', label: 'Parking' },
          { id: 'elevation', label: 'Building render' },
          ...(bank ? [{ id: 'bank' as const, label: 'Bank accounts' }] : []),
        ]}
      />
      <div className="mt-4" hidden={tab !== 'details'}>{details}</div>
      <div className="mt-4" hidden={tab !== 'charges'}>{charges}</div>
      <div className="mt-4" hidden={tab !== 'interest'}>{interest}</div>
      <div className="mt-4" hidden={tab !== 'parking'}>{parking}</div>
      <div className="mt-4" hidden={tab !== 'elevation'}>{elevation}</div>
      {bank && <div className="mt-4" hidden={tab !== 'bank'}>{bank}</div>}
    </div>
  )
}
