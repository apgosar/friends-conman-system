import { connection } from 'next/server'
import SettingsScreen from '@/components/settings/SettingsScreen'
import { prisma } from '@/lib/db'
import { emailConfigured } from '@/lib/email'
import { OPEN_REQUEST } from '@/lib/sales/holds'

export default async function SettingsPage() {
  await connection() // the settings are the running server's, never the build's
  const projects = await prisma.project.findMany({
    orderBy: { name: 'asc' },
    select: { id: true, name: true, saleApproval: true, _count: { select: { saleRequests: { where: OPEN_REQUEST } } } },
  })
  return <SettingsScreen emailConfigured={emailConfigured()} approval={projects.map(({ _count, ...p }) => ({ ...p, waiting: _count.saleRequests }))} />
}
