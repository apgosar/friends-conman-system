'use client'

import { LogOut } from 'lucide-react'
import { useRouter } from 'next/navigation'
import { type ReactNode, useState } from 'react'
import AppLogo from '@/components/layout/AppLogo'
import { Button, FeedbackProvider, ThemeSwitch } from '@/components/ui'
import { fetchJson, jsonRequest } from '@/lib/client/api'

interface UnitOption {
  saleId: string
  saleNumber: string
  projectName: string
  unitNumber: string
  configuration: string
}

interface PortalShellProps {
  buyerName: string
  activeSaleId: string
  sales: UnitOption[]
  children: ReactNode
}

export default function PortalShell({ buyerName, activeSaleId, sales, children }: PortalShellProps) {
  const router = useRouter()
  const [signingOut, setSigningOut] = useState(false)

  const handleSignOut = async () => {
    setSigningOut(true)
    try {
      await fetchJson('/api/portal/auth/logout', jsonRequest('POST'))
    } finally {
      router.push('/portal/login')
      router.refresh()
    }
  }

  return (
    <FeedbackProvider>
      <div className="portal-shell">
        <header className="portal-topbar">
          <div className="portal-topbar-inner">
            <div className="portal-brand">
              <AppLogo className="portal-brand-logo" />
              <div>
                <div className="portal-brand-title">Customer Portal</div>
                <div className="portal-brand-sub">Welcome, {buyerName}</div>
              </div>
            </div>

            <div className="portal-unit-switcher">
              {sales.length > 1 && (
                <>
                  <span className="text-xs text-muted">Your Bookings:</span>
                  {sales.map((s) => (
                    <Button
                      key={s.saleId}
                      size="sm"
                      variant={s.saleId === activeSaleId ? 'primary' : 'secondary'}
                      onClick={() => router.push(`/portal?saleId=${encodeURIComponent(s.saleId)}`)}
                    >
                      {s.projectName} · {s.unitNumber}
                    </Button>
                  ))}
                </>
              )}
              <ThemeSwitch />
              <Button size="sm" variant="ghost" loading={signingOut} onClick={handleSignOut}>
                <LogOut aria-hidden="true" /> Sign out
              </Button>
            </div>
          </div>
        </header>

        <main className="portal-container">{children}</main>
      </div>
    </FeedbackProvider>
  )
}
