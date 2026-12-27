import { auth } from '@/lib/auth'
import { redirect } from 'next/navigation'
import AppShell from '@/components/layout/AppShell'
import { approvalMenu } from '@/lib/sales/request-view'

export default async function AdminLayout({ children }: { children: React.ReactNode }) {
  const session = await auth()
  if (!session) {
    redirect('/login')
  }

  return <AppShell session={session} approvals={await approvalMenu(session.user)}>{children}</AppShell>
}
