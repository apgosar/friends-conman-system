import crypto from 'crypto'
import { prisma } from '@/lib/db'
import { fail } from '@/lib/errors'
import { logger } from '@/lib/logger'
import { CODE_TTL_MINUTES } from '@/lib/one-time-code'
import { normalizePhone, PHONE_ERROR, whatsappDigits } from '@/lib/phone'
import { clearBucket, clientIp, hit, peek } from '@/lib/rate-limit'
import { PORTAL_OTP_TEMPLATE, resolveTemplateId, sendWhatsApp, whatsappConfigured } from '@/lib/whatsapp'
import { findPortalSalesSummaryByPhone } from './auth'

const OTP_TTL_MS = CODE_TTL_MINUTES * 60 * 1000
const MAX_OTP_REQUESTS_PER_PHONE = 5
const MAX_OTP_REQUESTS_PER_IP = 15
const MAX_VERIFY_ATTEMPTS = 5
const RATE_WINDOW_MS = 15 * 60 * 1000

function hashOtp(phoneDigits: string, code: string): string {
  const secret = process.env.NEXTAUTH_SECRET ?? 'dev-only-portal-secret-do-not-use-in-prod'
  return crypto
    .createHmac('sha256', `neev-portal-otp-v1:${secret}`)
    .update(`${phoneDigits}:${code}`)
    .digest('hex')
}

function timingSafeHexEqual(a: string, b: string): boolean {
  if (a.length !== b.length) return false
  return crypto.timingSafeEqual(Buffer.from(a, 'utf8'), Buffer.from(b, 'utf8'))
}

type HeaderSource = { headers: { get(name: string): string | null } }

/** Validate a buyer's mobile number, confirm an active booking exists, and send a 6-digit WhatsApp OTP. */
export async function requestPortalOtp(rawPhone: string, req: HeaderSource): Promise<{ phoneDigits: string; maskedPhone: string; simulated: boolean }> {
  const parsed = normalizePhone(rawPhone)
  if (!parsed.ok || !parsed.value) throw fail('invalid', PHONE_ERROR)

  const phoneDigits = whatsappDigits(parsed.value)
  if (phoneDigits.length < 8) throw fail('invalid', PHONE_ERROR)

  const ip = clientIp(req)
  if (!(await hit(`portal-otp:ip:${ip}`, MAX_OTP_REQUESTS_PER_IP, RATE_WINDOW_MS)).ok) {
    throw fail('tooManyRequests')
  }
  if (!(await hit(`portal-otp:phone:${phoneDigits}`, MAX_OTP_REQUESTS_PER_PHONE, RATE_WINDOW_MS)).ok) {
    throw fail('tooManyRequests', 'Too many verification codes requested for this number. Please wait 15 minutes and try again')
  }

  const matched = await findPortalSalesSummaryByPhone(phoneDigits)
  if (matched.length === 0) {
    throw fail('notFound', 'No active booking was found for this mobile number. Contact the sales office if your number changed')
  }

  if (whatsappConfigured() && !resolveTemplateId(PORTAL_OTP_TEMPLATE)) {
    logger.error('GUPSHUP_TEMPLATE_PORTAL_OTP is not set, so buyers cannot sign in to the Customer Portal')
    throw fail('unavailable', 'Verification codes cannot be sent right now. Please contact the sales office')
  }

  const code = String(crypto.randomInt(100_000, 1_000_000))
  const codeHash = hashOtp(phoneDigits, code)
  const expiresAt = new Date(Date.now() + OTP_TTL_MS)

  // Housekeep expired OTP rows occasionally
  if (Math.random() < 0.05) {
    void prisma.portalOtp.deleteMany({ where: { expiresAt: { lt: new Date(Date.now() - 24 * 60 * 60 * 1000) } } }).catch(() => undefined)
  }

  const otpRow = await prisma.portalOtp.create({
    data: { phone: phoneDigits, codeHash, expiresAt },
  })

  try {
    // Gupshup Authentication templates with a Copy Code button expect [code, code] (body {{1}} + button {{1}})
    const res = await sendWhatsApp({
      to: phoneDigits,
      message: `${code} is your verification code for Neev CMS Customer Portal.`,
      templateName: PORTAL_OTP_TEMPLATE,
      templateBodyParams: [code, code],
    })
    const simulated = res.status === 'simulated'
    if (simulated && process.env.NODE_ENV !== 'production') {
      logger.info({ phone: `…${phoneDigits.slice(-4)}`, otp: code }, 'Customer Portal OTP (simulation mode)')
    }
    const maskedPhone = `+${phoneDigits.slice(0, Math.max(0, phoneDigits.length - 10))} ••••••${phoneDigits.slice(-4)}`.trim()
    return { phoneDigits, maskedPhone, simulated }
  } catch (err) {
    logger.error({ err, otpId: otpRow.id }, 'Could not send Customer Portal WhatsApp OTP')
    await prisma.portalOtp.delete({ where: { id: otpRow.id } }).catch(() => undefined)
    throw fail('unavailable', 'Could not send the verification code on WhatsApp right now. Please try again in a moment')
  }
}

/** Verify a 6-digit OTP and return the verified normalized phone digits. */
export async function verifyPortalOtp(rawPhone: string, rawCode: string, req: HeaderSource): Promise<{ phoneDigits: string }> {
  const parsed = normalizePhone(rawPhone)
  if (!parsed.ok || !parsed.value) throw fail('invalid', PHONE_ERROR)
  const phoneDigits = whatsappDigits(parsed.value)

  const code = rawCode.replace(/\s+/g, '')
  if (!/^\d{6}$/.test(code)) throw fail('invalid', 'Enter the 6-digit verification code sent on WhatsApp')

  const ip = clientIp(req)
  if (!(await hit(`portal-verify:ip:${ip}`, 30, RATE_WINDOW_MS)).ok) {
    throw fail('tooManyRequests')
  }
  const failBucket = `portal-verify:phone:${phoneDigits}`
  const failures = await peek(failBucket)
  if (failures && failures.count >= 10) {
    throw fail('tooManyRequests', 'Too many wrong attempts. Please wait 15 minutes and request a new code')
  }

  const latest = await prisma.portalOtp.findFirst({
    where: { phone: phoneDigits, consumedAt: null },
    orderBy: { createdAt: 'desc' },
  })

  if (!latest || latest.expiresAt <= new Date() || latest.attempts >= MAX_VERIFY_ATTEMPTS) {
    await hit(failBucket, 10, RATE_WINDOW_MS)
    throw fail('invalid', 'This verification code has expired. Request a new code')
  }

  const expectedHash = hashOtp(phoneDigits, code)
  if (!timingSafeHexEqual(latest.codeHash, expectedHash)) {
    await prisma.portalOtp.update({ where: { id: latest.id }, data: { attempts: { increment: 1 } } })
    await hit(failBucket, 10, RATE_WINDOW_MS)
    throw fail('invalid', 'Incorrect verification code. Check WhatsApp and try again')
  }

  // Consume atomically so the same code cannot be replayed
  const { count } = await prisma.portalOtp.updateMany({
    where: { id: latest.id, consumedAt: null },
    data: { consumedAt: new Date() },
  })
  if (count !== 1) throw fail('invalid', 'This verification code was already used. Request a new code')

  // Verify an active booking still exists
  const matched = await findPortalSalesSummaryByPhone(phoneDigits)
  if (matched.length === 0) {
    throw fail('notFound', 'No active booking was found for this mobile number')
  }

  await clearBucket(failBucket)
  return { phoneDigits }
}
