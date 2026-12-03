import { NextRequest, NextResponse } from 'next/server'
import { apiError, apiServerError } from '@/lib/api-error'
import { HttpError } from '@/lib/errors'
import { verifyPortalOtp } from '@/lib/portal/otp'
import { portalCookieOptions, signPortalToken } from '@/lib/portal/session'
import { parseBody, z } from '@/lib/validate'

const VerifyOtpSchema = z.object({
  phone: z.string().trim().min(1, 'Enter your mobile number'),
  code: z.string().trim().min(1, 'Enter the 6-digit verification code'),
})

// POST /api/portal/auth/verify-otp
export async function POST(req: NextRequest) {
  try {
    const parsed = await parseBody(req, VerifyOtpSchema)
    if (parsed.error) return parsed.error

    const { phoneDigits } = await verifyPortalOtp(parsed.data.phone, parsed.data.code, req)
    const token = await signPortalToken(phoneDigits)

    const res = NextResponse.json({ success: true })
    res.cookies.set({ ...portalCookieOptions(), value: token })
    return res
  } catch (err) {
    if (err instanceof HttpError) return apiError(err.kind, err.message)
    return apiServerError(err, 'portal/auth/verify-otp')
  }
}
