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
  activeSaleId: string
  sales: UnitOption[]
  children: ReactNode
}

export default function PortalShell({ activeSaleId, sales, children }: PortalShellProps) {
  const router = useRouter()
  const active = sales.find((s) => s.saleId === activeSaleId)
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
              <div className="min-w-0">
                <div className="portal-brand-title">{active?.projectName ?? 'Customer Portal'}</div>
                <div className="portal-brand-sub">Customer Portal</div>
              </div>
            </div>

            <div className="portal-topbar-actions">
              <ThemeSwitch />
              <Button size="sm" variant="ghost" loading={signingOut} onClick={handleSignOut} aria-label="Sign out">
                <LogOut aria-hidden="true" /> <span className="portal-signout-text">Sign out</span>
              </Button>
            </div>

            {sales.length > 1 && (
              <div className="portal-unit-switcher">
                <span className="text-sm text-muted">Your flats:</span>
                {sales.map((s) => (
                  <Button
                    key={s.saleId}
                    size="sm"
                    variant={s.saleId === activeSaleId ? 'primary' : 'secondary'}
                    aria-pressed={s.saleId === activeSaleId}
                    onClick={() => router.push(`/portal?saleId=${encodeURIComponent(s.saleId)}`)}
                  >
                    {s.projectName} · {s.unitNumber}
                  </Button>
                ))}
              </div>
            )}
          </div>
        </header>

        <main className="portal-container">{children}</main>
      </div>
    </FeedbackProvider>
  )
}
