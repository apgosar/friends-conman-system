import { describe, expect, it } from 'vitest'
import { signPortalToken, verifyPortalToken } from '@/lib/portal/session'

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
