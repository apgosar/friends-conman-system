import type { Metadata, Viewport } from 'next'
import '@fontsource-variable/inter'
import '@fontsource-variable/plus-jakarta-sans'
import '@/styles/globals.css'
import ThemeSync from '@/components/layout/ThemeSync'
import { DEFAULT_THEME, THEME_SCRIPT } from '@/lib/theme'

export const metadata: Metadata = {
  title: 'Neev CMS — Property Management',
  description: 'Property Developer Sales & Document Management System',
}

export const viewport: Viewport = {
  width: 'device-width',
  initialScale: 1,
  // no themeColor or colorScheme here: they follow the person's theme (THEME_SCRIPT and tokens.css)
}

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    // The script changes data-theme before React starts, so the difference from the server's markup is expected
    <html lang="en" data-theme={DEFAULT_THEME} suppressHydrationWarning>
      <head>
        <script dangerouslySetInnerHTML={{ __html: THEME_SCRIPT }} />
      </head>
      <body>
        <ThemeSync />
        {children}
      </body>
    </html>
  )
}
