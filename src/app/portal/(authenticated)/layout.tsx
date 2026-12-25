import { redirect } from 'next/navigation'
import type { ReactNode } from 'react'
import { getPortalContext } from '@/lib/portal/auth'
import { PORTAL_SIGN_IN_AGAIN } from '@/lib/portal/session'

export default async function AuthenticatedPortalLayout({ children }: { children: ReactNode }) {
  const ctx = await getPortalContext()
  if (!ctx) redirect(PORTAL_SIGN_IN_AGAIN)
  return <>{children}</>
}
