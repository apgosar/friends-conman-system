import { NextRequest } from 'next/server'
import { apiError, apiServerError } from '@/lib/api-error'
import { HttpError } from '@/lib/errors'
import { requestPortalOtp } from '@/lib/portal/otp'
import { parseBody, z } from '@/lib/validate'

const RequestOtpSchema = z.object({
  phone: z.string().trim().min(1, 'Enter your mobile number'),
})

// POST /api/portal/auth/request-otp
export async function POST(req: NextRequest) {
  try {
    const parsed = await parseBody(req, RequestOtpSchema)
    if (parsed.error) return parsed.error

    const result = await requestPortalOtp(parsed.data.phone, req)
    return Response.json({
      success: true,
      data: {
        maskedPhone: result.maskedPhone,
        simulated: result.simulated,
      },
    })
  } catch (err) {
    if (err instanceof HttpError) return apiError(err.kind, err.message)
    return apiServerError(err, 'portal/auth/request-otp')
  }
}
