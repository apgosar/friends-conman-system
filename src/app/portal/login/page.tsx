'use client'

import { ArrowLeft, ClipboardPaste } from 'lucide-react'
import { useRouter } from 'next/navigation'
import { type FormEvent, useEffect, useRef, useState } from 'react'
import ChannelIcon from '@/components/comms/ChannelIcon'
import AppLogo from '@/components/layout/AppLogo'
import { Alert, Button, CodeField, PhoneField, ThemeSwitch } from '@/components/ui'
import { ApiError, errorMessage, fetchJson, jsonRequest } from '@/lib/client/api'
import { CODE_LENGTH, CODE_TTL_MINUTES, codeFromText } from '@/lib/one-time-code'

const RESEND_WAIT_MS = 30_000

export default function PortalLoginPage() {
  const router = useRouter()
  const [step, setStep] = useState<'phone' | 'otp'>('phone')
  const [phone, setPhone] = useState('')
  const [maskedPhone, setMaskedPhone] = useState('')
  const [simulated, setSimulated] = useState(false)
  const [code, setCode] = useState('')
  const codeRef = useRef<HTMLInputElement>(null)
  const [codeError, setCodeError] = useState('') // about the digits; `error` is about everything else
  const [error, setError] = useState('')
  const [resent, setResent] = useState(false)
  const [busy, setBusy] = useState<'send' | 'verify' | null>(null)

  // Counted from the clock: a phone stops timers while the customer is in WhatsApp
  const [resendAt, setResendAt] = useState(0)
  const [now, setNow] = useState(0)
  const resendIn = Math.max(0, Math.ceil((resendAt - now) / 1000))
  const waiting = resendIn > 0
  useEffect(() => {
    if (!waiting) return
    const timer = setInterval(() => setNow(Date.now()), 1000)
    return () => clearInterval(timer)
  }, [waiting])

  const requestCode = async () => {
    setError('')
    setCodeError('')
    setResent(false)
    setBusy('send')
    try {
      const res = await fetchJson<{ data: { maskedPhone: string; simulated: boolean } }>(
        '/api/portal/auth/request-otp',
        jsonRequest('POST', { phone }),
      )
      setMaskedPhone(res.data.maskedPhone)
      setSimulated(res.data.simulated)
      setCode('')
      setResent(step === 'otp')
      setNow(Date.now())
      setResendAt(Date.now() + RESEND_WAIT_MS)
      setStep('otp')
      codeRef.current?.focus()
    } catch (err) {
      setError(errorMessage(err))
    } finally {
      setBusy(null)
    }
  }

  const verify = async (entered: string) => {
    setError('')
    setBusy('verify')
    try {
      await fetchJson('/api/portal/auth/verify-otp', jsonRequest('POST', { phone, code: entered }))
      router.push('/portal') // stays busy until the portal opens: the code is used up, a second try would fail
      router.refresh()
    } catch (err) {
      setBusy(null)
      if (err instanceof ApiError && err.status >= 400 && err.status < 500) {
        setCodeError(errorMessage(err))
        setCode('')
        codeRef.current?.focus()
      } else {
        setError(errorMessage(err)) // no connection, or our side: the code is kept, to try again with the button
      }
    }
  }

  const changeCode = (next: string) => {
    setCode(next)
    setCodeError('')
    setResent(false)
    if (next.length === CODE_LENGTH) void verify(next)
  }

  const pasteCode = async () => {
    try {
      const copied = codeFromText(await navigator.clipboard.readText())
      if (copied) return changeCode(copied)
      setCodeError(`No ${CODE_LENGTH}-digit code was copied. Copy the code from WhatsApp, then try again`)
    } catch {
      setCodeError('Could not read the copied code. Tap the boxes and paste it there')
    }
    codeRef.current?.focus()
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

            <form onSubmit={(e: FormEvent) => { e.preventDefault(); void requestCode() }} className="flex dir-col gap-5">
              {error && <Alert variant="danger">{error}</Alert>}

              <PhoneField
                id="portal-phone"
                label="Registered mobile number"
                value={phone}
                onValueChange={setPhone}
                required
              />

              <Button type="submit" variant="primary" size="lg" block loading={busy === 'send'}>
                <ChannelIcon channel="WHATSAPP" /> Send code on WhatsApp
              </Button>
            </form>
          </>
        ) : (
          <>
            <h1 className="auth-title">Enter verification code</h1>
            <p className="auth-subtitle">
              We sent a 6-digit code on WhatsApp to <strong className="nowrap">{maskedPhone}</strong>
            </p>

            <form onSubmit={(e: FormEvent) => { e.preventDefault(); void verify(code) }} className="flex dir-col gap-5">
              {simulated && (
                <Alert variant="info">
                  WhatsApp simulation mode is active on this server. Check the server logs for the 6-digit OTP code.
                </Alert>
              )}
              {resent && <Alert variant="success">A new code is on its way. The earlier code no longer works</Alert>}
              {error && <Alert variant="danger">{error}</Alert>}

              <CodeField
                ref={codeRef}
                id="portal-otp"
                label={`${CODE_LENGTH}-digit verification code`}
                hint={`Valid for ${CODE_TTL_MINUTES} minutes`}
                error={codeError}
                value={code}
                onValueChange={changeCode}
                readOnly={busy !== null}
                required
                autoFocus
              />

              {/* missing on a page opened without https, and in older browsers */}
              {typeof navigator !== 'undefined' && !!navigator.clipboard?.readText && (
                <Button block disabled={busy !== null} onClick={() => void pasteCode()}>
                  <ClipboardPaste aria-hidden="true" /> Paste copied code
                </Button>
              )}

              <Button type="submit" variant="primary" size="lg" block loading={busy === 'verify'} disabled={busy !== null || code.length < CODE_LENGTH}>
                {busy === 'verify' ? 'Signing you in' : <>Verify &amp; Sign In</>}
              </Button>

              <div className="flex justify-between items-center gap-3 wrap">
                <Button
                  size="sm"
                  variant="ghost"
                  disabled={busy !== null}
                  onClick={() => {
                    setStep('phone')
                    setError('')
                    setCodeError('')
                    setResent(false)
                  }}
                >
                  <ArrowLeft aria-hidden="true" /> Change number
                </Button>
                <Button
                  size="sm"
                  variant="ghost"
                  loading={busy === 'send'}
                  disabled={busy !== null || waiting}
                  onClick={() => void requestCode()}
                >
                  {waiting ? `Resend code in ${resendIn} s` : 'Resend code'}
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
