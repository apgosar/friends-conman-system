import { NextResponse } from 'next/server'
import { portalCookieOptions } from '@/lib/portal/session'

// POST /api/portal/auth/logout
export async function POST() {
  const res = NextResponse.json({ success: true })
  res.cookies.set({ ...portalCookieOptions(0), value: '' })
  return res
}
