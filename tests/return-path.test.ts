import { describe, it, expect } from 'vitest'
import { loginPath, safeReturnPath } from '@/lib/return-path'

describe('the page to open after signing in', () => {
  it('is the page asked for, with its filters', () => {
    expect(safeReturnPath('/sales/approvals/abc')).toBe('/sales/approvals/abc')
    expect(safeReturnPath('/payments?project=p1&tab=gst')).toBe('/payments?project=p1&tab=gst')
    expect(loginPath('/sales/approvals/abc?x=1&y=2')).toBe('/login?next=%2Fsales%2Fapprovals%2Fabc%3Fx%3D1%26y%3D2')
  })
  it('is never on another site, however the address is written', () => {
    for (const bad of [
      'https://evil.example', '//evil.example', '///evil.example', '/\\evil.example', '\\\\evil.example', '/\t/evil.example', '/\n/evil.example', '/.//evil.example', '/a/..//evil.example',
      '/%2e//evil.example', 'javascript:alert(1)', ' /sales', 'sales', '', null, undefined, ['/sales'], '/' + 'a'.repeat(600),
    ]) expect(safeReturnPath(bad), String(bad)).toBeNull()
  })
  it('is never the sign-in page, the customer portal or an address that is not a page', () => {
    for (const no of ['/', '/login', '/login?next=/sales', '/api/sales', '/portal', '/portal/login', '/license-expired', '/x/../api/users']) expect(safeReturnPath(no), no).toBeNull()
    expect(safeReturnPath('/portals-list')).toBe('/portals-list') // only the portal itself
  })
  it('keeps the plain sign-in address when there is nothing to come back to', () => {
    for (const plain of ['/', '/dashboard', '/api/sales', '//evil.example']) expect(loginPath(plain)).toBe('/login')
  })
})
