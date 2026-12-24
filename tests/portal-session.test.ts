import { describe, expect, it } from 'vitest'
import { PORTAL_SIGN_IN_AGAIN, signPortalToken, skipsPortalLogin, verifyPortalToken } from '@/lib/portal/session'

describe('Customer Portal session token', () => {
  const secret = 'test-secret-for-portal-sessions-32-chars-minimum'

  it('signs and verifies a valid phone token within its lifetime', async () => {
    const now = 1_700_000_000_000
    const token = await signPortalToken('919876543210', { nowMs: now, maxAgeSeconds: 3600, secret })
    const verified = await verifyPortalToken(token, { nowMs: now + 60_000, secret })
    expect(verified).not.toBeNull()
    expect(verified?.phone).toBe('919876543210')
  })

  it('rejects expired tokens', async () => {
    const now = 1_700_000_000_000
    const token = await signPortalToken('919876543210', { nowMs: now, maxAgeSeconds: 60, secret })
    const expired = await verifyPortalToken(token, { nowMs: now + 61_000, secret })
    expect(expired).toBeNull()
  })

  it('rejects tampered payloads and tokens signed with a different secret', async () => {
    const token = await signPortalToken('919876543210', { secret })
    const [, sig] = token.split('.')
    const forgedPayload = Buffer.from(JSON.stringify({ phone: '919999999999', iat: 1, exp: 9999999999 })).toString('base64url')
    expect(await verifyPortalToken(`${forgedPayload}.${sig}`, { secret })).toBeNull()
    expect(await verifyPortalToken(token, { secret: 'another-secret-entirely-different-from-first' })).toBeNull()
  })
})

describe('the login page of a signed-in buyer', () => {
  const params = (address: string) => new URL(address, 'http://localhost').searchParams

  it('is skipped, so the portal opens at once', () => {
    expect(skipsPortalLogin('919876543210', params('/portal/login'))).toBe(true)
    expect(skipsPortalLogin(null, params('/portal/login'))).toBe(false)
  })

  it('is shown when the session no longer opens a booking, instead of sending the buyer back and forth', () => {
    expect(skipsPortalLogin('919876543210', params(PORTAL_SIGN_IN_AGAIN))).toBe(false)
  })
})
