import { auth } from '@/lib/auth'
import { NextResponse } from 'next/server'
import { deploymentConfig } from '@/lib/deployment-config'
import { getLicenseStatus, isBlocked } from '@/lib/license/verify'
import { isInternalRequest } from '@/lib/internal-auth'
import { canAccessPath, FALLBACK_PATH } from '@/lib/authz'
import { RETURN_PARAM, loginPath, safeReturnPath } from '@/lib/return-path'
import { readPortalPhoneFromRequest, skipsPortalLogin } from '@/lib/portal/session'

export default auth(async (req) => {
  const { pathname } = req.nextUrl
  const isLoggedIn = !!req.auth

  // Always allow: static assets, Next.js internals, public uploads, auth API, portal auth API, cron,
  // health checks, and the license-expired page itself (else a blocked deployment
  // could never show the reason it's blocked).
  const alwaysPublic = /^\/(api\/auth|api\/portal\/auth|api\/cron|api\/webhooks|api\/health|_next\/static|_next\/image|favicon\.ico|icon\.svg|apple-icon\.png|uploads|license-expired)/.test(pathname)
  if (alwaysPublic) return NextResponse.next()

  // Server-to-server fetches of documents to attach to a message (comms dispatcher): generated documents and
  // uploaded files such as an architect certificate. The route re-checks the token.
  if ((pathname.startsWith('/api/documents/preview/') || pathname.startsWith('/api/files/')) && isInternalRequest(req)) return NextResponse.next()

  // On-prem license gate — no-op on cloud (deploymentConfig.licenseEnforced is false there).
  // Fails closed: a missing/invalid/expired-past-grace license blocks everything below.
  if (deploymentConfig.licenseEnforced) {
    const license = await getLicenseStatus(req.nextUrl.hostname)
    if (isBlocked(license.state)) {
      if (pathname.startsWith('/api/')) {
        return NextResponse.json({ error: 'License invalid or expired', detail: license.message }, { status: 402 })
      }
      return NextResponse.redirect(new URL('/license-expired', req.url))
    }
  }

  // Customer Portal (/portal/* and /api/portal/*): guarded by its own isolated session cookie, never staff NextAuth
  if (pathname === '/portal/login') {
    const portalPhone = await readPortalPhoneFromRequest(req)
    if (skipsPortalLogin(portalPhone, req.nextUrl.searchParams)) return NextResponse.redirect(new URL('/portal', req.url))
    return NextResponse.next()
  }
  if (pathname === '/portal' || pathname.startsWith('/portal/') || pathname.startsWith('/api/portal/')) {
    const portalPhone = await readPortalPhoneFromRequest(req)
    if (!portalPhone) {
      if (pathname.startsWith('/api/')) {
        return NextResponse.json({ error: 'Please sign in to continue' }, { status: 401 })
      }
      return NextResponse.redirect(new URL('/portal/login', req.url))
    }
    return NextResponse.next()
  }

  // Login page: someone signed in already goes on to the page they asked for, else the dashboard
  if (pathname === '/login') {
    if (isLoggedIn) return NextResponse.redirect(new URL(safeReturnPath(req.nextUrl.searchParams.get(RETURN_PARAM)) ?? '/dashboard', req.url))
    return NextResponse.next()
  }

  // Everything else requires authentication; signing in then opens the page they asked for
  if (!isLoggedIn) {
    return NextResponse.redirect(new URL(loginPath(pathname + req.nextUrl.search), req.url))
  }

  // Page-level access by role. Hiding a sidebar link is not access control: without this a read-only user could
  // open /users or /reports by typing the URL. (API routes enforce their own permission as well.)
  if (!pathname.startsWith('/api/') && !canAccessPath(req.auth?.user?.role, pathname)) {
    return NextResponse.redirect(new URL(FALLBACK_PATH, req.url))
  }

  return NextResponse.next()
})

export const config = {
  matcher: ['/((?!_next/static|_next/image|favicon.ico|icon.svg|apple-icon.png).*)'],
}
