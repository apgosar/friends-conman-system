'use client'

import { useEffect, useState } from 'react'
import ProjectFilter from '@/components/projects/ProjectFilter'
import { Button, Input, Select } from '@/components/ui'
import { useAddressFilter } from '@/lib/client/use-address-filter'

/** The search, project and status filters of the All Sales page (see use-address-filter). */
export default function SalesFilters({ projects }: { projects: { id: string; name: string }[] }) {
  const { get, set, pending } = useAddressFilter()
  const [query, setQuery] = useState(get('q'))
  const project = get('project')
  const status = get('status')

  // Search as the person types, a moment after they stop
  useEffect(() => {
    if (query.trim() === get('q')) return
    const timer = setTimeout(() => set({ q: query.trim() }), 300)
    return () => clearTimeout(timer)
    // eslint-disable-next-line react-hooks/exhaustive-deps -- only the typed text starts a search
  }, [query])

  return (
    <div className="toolbar">
      <Input
        type="search"
        className="toolbar-grow max-w-sm"
        placeholder="Search buyer name or flat number"
        aria-label="Search sales by buyer name or flat number"
        value={query}
        onChange={(e) => setQuery(e.target.value)}
      />
      <ProjectFilter projects={projects} />
      <Select className="project-filter" aria-label="Status" value={['active', 'cancelled', 'switched'].includes(status) ? status : ''} onChange={(e) => set({ status: e.target.value })}>
        <option value="">All statuses</option>
        <option value="active">Active</option>
        <option value="cancelled">Cancelled</option>
        <option value="switched">Switched</option>
      </Select>
      {(query || project || status) && <Button variant="ghost" size="sm" onClick={() => { setQuery(''); set({ q: '', project: '', status: '' }) }}>Clear</Button>}
      {pending && <span className="text-sm text-muted">Searching…</span>}
    </div>
  )
}
