/**
 * Prints a Customer Portal session (the `neev_portal_session` cookie value) for the layout check, so it can open the
 * buyer's screens without a WhatsApp code. DISPOSABLE DATABASES ONLY: it refuses any database whose name does not
 * contain "test", "ui", "ci" or "demo".
 *
 *   PORTAL_TOKEN=$(npx tsx scripts/portal-token.ts) node scripts/visual-check.mjs
 *
 * It picks the worst case the portal has to survive: the active sale with the most co-buyers and demands (on the stress
 * data, crore figures and long names). Uses the app's own signing (NEXTAUTH_SECRET must match the running app's).
 */
import { PrismaClient } from '@prisma/client'
import { whatsappDigits } from '@/lib/phone'
import { signPortalToken } from '@/lib/portal/session'
import { activeSale } from '@/lib/soft-delete'

const prisma = new PrismaClient()

async function main() {
  const name = (process.env.DATABASE_URL ?? '').split('?')[0].split('/').pop() ?? ''
  if (!/test|ui|ci|demo/i.test(name)) throw new Error(`Refusing to sign a portal session for database "${name}": its name must contain test, ui, ci or demo`)
  const sales = await prisma.sale.findMany({
    where: { ...activeSale, buyers: { some: { whatsappNumber: { not: null } } } },
    select: { buyers: { orderBy: { sequence: 'asc' }, select: { whatsappNumber: true } }, _count: { select: { paymentSchedules: true, payments: true } } },
  })
  const worst = sales.sort((a, b) => b.buyers.length - a.buyers.length || b._count.paymentSchedules - a._count.paymentSchedules || b._count.payments - a._count.payments)[0]
  const phone = worst?.buyers.find((b) => b.whatsappNumber)?.whatsappNumber
  if (!phone) throw new Error('No sale with a buyer mobile number: load the demo data first (npx tsx prisma/seed.ts)')
  process.stdout.write(await signPortalToken(whatsappDigits(phone)))
}

main().finally(() => prisma.$disconnect()).catch((e) => { process.stderr.write(`${e.message}\n`); process.exit(1) })
