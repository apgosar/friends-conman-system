'use client'

import { useLayoutEffect } from 'react'
import { applyTheme, useTheme } from '@/lib/client/theme'

/** On every page: keeps it in the chosen theme when the device or another tab changes, and when React draws <html> again. */
export default function ThemeSync() {
  const theme = useTheme()
  useLayoutEffect(applyTheme, [theme])
  return null
}
