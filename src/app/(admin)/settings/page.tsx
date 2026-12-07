import { connection } from 'next/server'
import SettingsScreen from '@/components/settings/SettingsScreen'
import { emailConfigured } from '@/lib/email'

export default async function SettingsPage() {
  await connection() // the settings are the running server's, never the build's
  return <SettingsScreen emailConfigured={emailConfigured()} />
}
