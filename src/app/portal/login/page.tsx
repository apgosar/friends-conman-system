'use client'

import { ArrowLeft } from 'lucide-react'
import { useRouter } from 'next/navigation'
import { type FormEvent, useState } from 'react'
import ChannelIcon from '@/components/comms/ChannelIcon'
import AppLogo from '@/components/layout/AppLogo'
import { Alert, Button, PhoneField, TextField, ThemeSwitch } from '@/components/ui'
import { errorMessage, fetchJson, jsonRequest } from '@/lib/client/api'

export default function PortalLoginPage() {
  const router = useRouter()
  const [step, setStep] = useState<'phone' | 'otp'>('phone')
  const [phone, setPhone] = useState('')
  const [maskedPhone, setMaskedPhone] = useState('')
  const [simulated, setSimulated] = useState(false)
  const [code, setCode] = useState('')
  const [error, setError] = useState('')
  const [loading, setLoading] = useState(false)

  const handleRequestOtp = async (e: FormEvent) => {
    e.preventDefault()
    setError('')
    setLoading(true)
    try {
      const res = await fetchJson<{ data: { maskedPhone: string; simulated: boolean } }>(
        '/api/portal/auth/request-otp',
        jsonRequest('POST', { phone }),
      )
      setMaskedPhone(res.data.maskedPhone)
      setSimulated(res.data.simulated)
      setCode('')
      setStep('otp')
    } catch (err) {
      setError(errorMessage(err))
    } finally {
      setLoading(false)
    }
  }

  const handleVerifyOtp = async (e: FormEvent) => {
    e.preventDefault()
    setError('')
    setLoading(true)
    try {
      await fetchJson('/api/portal/auth/verify-otp', jsonRequest('POST', { phone, code }))
      router.push('/portal')
      router.refresh()
    } catch (err) {
      setError(errorMessage(err))
    } finally {
      setLoading(false)
    }
  }

  return (
    <div className="auth-page">
      <div className="auth-card">
        <div className="auth-logo">
          <AppLogo className="auth-logo-icon" />
          <div>
            <div className="auth-logo-name">Customer Portal</div>
            <div className="auth-logo-sub">Flat, Progress &amp; Account Portal</div>
          </div>
        </div>

        {step === 'phone' ? (
          <>
            <h1 className="auth-title">Sign in with WhatsApp</h1>
            <p className="auth-subtitle">
              Enter the mobile number registered on your booking to receive a 6-digit verification code on WhatsApp
            </p>

            <form onSubmit={handleRequestOtp} className="flex dir-col gap-5">
              {error && <Alert variant="danger">{error}</Alert>}

              <PhoneField
                id="portal-phone"
                label="Registered mobile number"
                value={phone}
                onValueChange={setPhone}
                required
              />

              <Button type="submit" variant="primary" size="lg" block loading={loading}>
                <ChannelIcon channel="WHATSAPP" /> Send code on WhatsApp
              </Button>
            </form>
          </>
        ) : (
          <>
            <h1 className="auth-title">Enter verification code</h1>
            <p className="auth-subtitle">
              We sent a 6-digit code on WhatsApp to <strong>{maskedPhone}</strong>
            </p>

            <form onSubmit={handleVerifyOtp} className="flex dir-col gap-5">
              {simulated && (
                <Alert variant="info">
                  WhatsApp simulation mode is active on this server. Check the server logs for the 6-digit OTP code.
                </Alert>
              )}
              {error && <Alert variant="danger">{error}</Alert>}

              <TextField
                id="portal-otp"
                label="6-digit verification code"
                inputMode="numeric"
                autoComplete="one-time-code"
                maxLength={6}
                placeholder="123456"
                value={code}
                onChange={(e) => setCode(e.target.value.replace(/\D/g, '').slice(0, 6))}
                required
                autoFocus
              />

              <Button type="submit" variant="primary" size="lg" block loading={loading}>
                Verify &amp; Sign In
              </Button>

              <div className="flex justify-between items-center gap-3 wrap">
                <Button
                  size="sm"
                  variant="ghost"
                  disabled={loading}
                  onClick={() => {
                    setStep('phone')
                    setError('')
                  }}
                >
                  <ArrowLeft aria-hidden="true" /> Change number
                </Button>
                <Button
                  size="sm"
                  variant="ghost"
                  disabled={loading}
                  onClick={(e) => void handleRequestOtp(e as unknown as FormEvent)}
                >
                  Resend code
                </Button>
              </div>
            </form>
          </>
        )}
        <div className="auth-theme"><ThemeSwitch /></div>
      </div>
    </div>
  )
}
