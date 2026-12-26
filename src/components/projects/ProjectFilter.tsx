'use client'

import { Select } from '@/components/ui'
import { useAddressFilter } from '@/lib/client/use-address-filter'

/**
 * "All projects" or one of them, kept in the address as ?project=… (the page reads it with chooseProject): the same picker on
 * every page that can be narrowed to a project. Not there while there is nothing to pick from.
 */
export default function ProjectFilter({ projects }: { projects: { id: string; name: string }[] }) {
  const { get, set, pending } = useAddressFilter()
  const chosen = get('project')
  if (projects.length < 2) return null
  return (
    <Select
      className="project-filter"
      aria-label="Project"
      aria-busy={pending}
      value={projects.some((p) => p.id === chosen) ? chosen : ''}
      onChange={(e) => set({ project: e.target.value })}
    >
      <option value="">All projects</option>
      {projects.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
    </Select>
  )
}
