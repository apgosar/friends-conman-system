/**
 * Isolated Customer Portal session token (`neev_portal_session`), completely separate from staff NextAuth sessions.
 * Uses Web Crypto (`crypto.subtle`) so both the Edge proxy (`src/proxy.ts`) and Node server routes share the exact
 * same implementation. Domain-separated from staff tokens (`neev-portal-session-v1:`) so neither token is ever accepted
 * for the other surface.
 */

export const PORTAL_COOKIE = 'neev_portal_session'
export const PORTAL_SESSION_MAX_AGE_SECONDS = 7 * 24 * 60 * 60 // 7 days

export interface PortalTokenPayload {
  /** Normalized WhatsApp digits with country code, e.g. "919876543210" */
  phone: string
  iat: number
  exp: number
}

const enc = new TextEncoder()

function toBase64Url(bytes: Uint8Array): string {
  let binary = ''
  for (let i = 0; i < bytes.length; i++) binary += String.fromCharCode(bytes[i])
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')
}

function fromBase64Url(str: string): Uint8Array | null {
  try {
    const padded = str.replace(/-/g, '+').replace(/_/g, '/') + '==='.slice((str.length + 3) % 4)
    const binary = atob(padded)
    const out = new Uint8Array(binary.length)
    for (let i = 0; i < binary.length; i++) out[i] = binary.charCodeAt(i)
    return out
  } catch {
    return null
  }
}

async function getSigningKey(secret?: string): Promise<CryptoKey> {
  const raw = secret ?? process.env.NEXTAUTH_SECRET ?? 'dev-only-portal-secret-do-not-use-in-prod'
  const keyBytes = enc.encode(`neev-portal-session-v1:${raw}`)
  return crypto.subtle.importKey('raw', keyBytes, { name: 'HMAC', hash: 'SHA-256' }, false, ['sign', 'verify'])
}

export async function signPortalToken(
  phone: string,
  options: { nowMs?: number; maxAgeSeconds?: number; secret?: string } = {},
): Promise<string> {
  const nowSec = Math.floor((options.nowMs ?? Date.now()) / 1000)
  const maxAge = options.maxAgeSeconds ?? PORTAL_SESSION_MAX_AGE_SECONDS
  const payload: PortalTokenPayload = { phone, iat: nowSec, exp: nowSec + maxAge }
  const bodyB64 = toBase64Url(enc.encode(JSON.stringify(payload)))
  const key = await getSigningKey(options.secret)
  const sig = await crypto.subtle.sign('HMAC', key, enc.encode(bodyB64))
  return `${bodyB64}.${toBase64Url(new Uint8Array(sig))}`
}

export async function verifyPortalToken(
  token: string | undefined | null,
  options: { nowMs?: number; secret?: string } = {},
): Promise<PortalTokenPayload | null> {
  if (!token || typeof token !== 'string') return null
  const dot = token.indexOf('.')
  if (dot <= 0 || dot !== token.lastIndexOf('.')) return null

  const bodyB64 = token.slice(0, dot)
  const sigBytes = fromBase64Url(token.slice(dot + 1))
  if (!sigBytes) return null

  const key = await getSigningKey(options.secret)
  const valid = await crypto.subtle.verify('HMAC', key, sigBytes as BufferSource, enc.encode(bodyB64))
  if (!valid) return null

  const bodyBytes = fromBase64Url(bodyB64)
  if (!bodyBytes) return null

  try {
    const parsed = JSON.parse(new TextDecoder().decode(bodyBytes)) as Partial<PortalTokenPayload>
    if (typeof parsed.phone !== 'string' || !/^\d{8,15}$/.test(parsed.phone)) return null
    if (typeof parsed.exp !== 'number' || typeof parsed.iat !== 'number') return null
    const nowSec = Math.floor((options.nowMs ?? Date.now()) / 1000)
    if (parsed.exp <= nowSec) return null
    return { phone: parsed.phone, iat: parsed.iat, exp: parsed.exp }
  } catch {
    return null
  }
}

export function portalCookieOptions(maxAge = PORTAL_SESSION_MAX_AGE_SECONDS) {
  return {
    name: PORTAL_COOKIE,
    httpOnly: true,
    sameSite: 'lax' as const,
    secure: process.env.NODE_ENV === 'production',
    path: '/',
    maxAge,
  }
}

/**
 * Where a page sends a buyer whose session is genuine but no longer opens any booking (number changed by the office,
 * booking cancelled). The plain login address sends a signed-in buyer back to the portal, which would loop for ever.
 */
export const PORTAL_SIGN_IN_AGAIN = '/portal/login?again=1'

/** Whether the login page should be skipped for this visitor: they are signed in and were not just sent away. */
export const skipsPortalLogin = (phone: string | null, params: URLSearchParams): boolean => phone !== null && !params.has('again')

type CookieReader = { cookies: { get(name: string): { value: string } | undefined } }

export async function readPortalPhoneFromRequest(req: CookieReader): Promise<string | null> {
  const raw = req.cookies.get(PORTAL_COOKIE)?.value
  const verified = await verifyPortalToken(raw)
  return verified?.phone ?? null
}
