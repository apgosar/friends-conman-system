'use client'

import { useEffect, useState } from 'react'
import ProjectFilter from '@/components/projects/ProjectFilter'
import { Button, Input } from '@/components/ui'
import { useAddressFilter } from '@/lib/client/use-address-filter'

/** The search and project filter of the All Sales page (see use-address-filter). */
export default function SalesFilters({ projects }: { projects: { id: string; name: string }[] }) {
  const { get, set, pending } = useAddressFilter()
  const [query, setQuery] = useState(get('q'))
  const project = get('project')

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
      {(query || project) && <Button variant="ghost" size="sm" onClick={() => { setQuery(''); set({ q: '', project: '' }) }}>Clear</Button>}
      {pending && <span className="text-sm text-muted">Searching…</span>}
    </div>
  )
}
