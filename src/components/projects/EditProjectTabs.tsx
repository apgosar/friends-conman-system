'use client'

import { useState, type ReactNode } from 'react'
import { Tabs } from '@/components/ui'
import BackToProject from './BackToProject'

type Tab = 'details' | 'charges' | 'interest' | 'parking' | 'elevation'

/**
 * The edit project screen in tabs: the project's details, its other charges, interest settings, parking, and proposed building render.
 * All stay on the page (the ones not shown are only hidden), so what was typed in one is not lost when another is opened.
 */
export default function EditProjectTabs({
  projectId,
  details,
  charges,
  interest,
  parking,
  elevation,
}: {
  projectId: string
  details: ReactNode
  charges: ReactNode
  interest: ReactNode
  parking: ReactNode
  elevation: ReactNode
}) {
  const [tab, setTab] = useState<Tab>('details')
  return (
    <div className="max-w-lg mx-auto">
      <div className="flex justify-between items-center gap-3 wrap mb-4">
        <h3 className="m-0">Edit Project</h3>
        <BackToProject projectId={projectId} />
      </div>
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
        ]}
      />
      <div className="mt-4" hidden={tab !== 'details'}>{details}</div>
      <div className="mt-4" hidden={tab !== 'charges'}>{charges}</div>
      <div className="mt-4" hidden={tab !== 'interest'}>{interest}</div>
      <div className="mt-4" hidden={tab !== 'parking'}>{parking}</div>
      <div className="mt-4" hidden={tab !== 'elevation'}>{elevation}</div>
    </div>
  )
}
