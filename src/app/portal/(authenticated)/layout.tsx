import { redirect } from 'next/navigation'
import type { ReactNode } from 'react'
import { getPortalContext } from '@/lib/portal/auth'

export default async function AuthenticatedPortalLayout({ children }: { children: ReactNode }) {
  const ctx = await getPortalContext()
  if (!ctx) redirect('/portal/login')
  return <>{children}</>
}
