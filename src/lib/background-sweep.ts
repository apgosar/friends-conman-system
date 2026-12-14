import { logger } from '@/lib/logger'

/**
 * The background check: every 15 minutes the server sends whatever is still waiting, so everything queued goes out within
 * the hour even when the request that queued it could not finish the job (the server restarted, the email or WhatsApp
 * provider was down for a while, a PDF could not be made at that moment):
 *  - messages still Pending in Communications (demand letters, receipts, reminders...): lib/comms-dispatcher.ts
 *  - quotes left Sending… on their card: lib/quote-share.ts
 * Both take each item with a conditional update, so this never sends anything twice alongside a request or the daily job.
 * Started once per server process by src/instrumentation.ts.
 */
export const SWEEP_EVERY_MS = 15 * 60 * 1000

export async function runBackgroundSweep(): Promise<void> {
  const { dispatchAllPending } = await import('@/lib/comms-dispatcher')
  const { sendStuckQuoteShares } = await import('@/lib/quote-share')
  const sent = await dispatchAllPending()
  const quotes = await sendStuckQuoteShares()
  if (sent.length > 0 || quotes > 0) logger.info({ messages: sent.length, quotes }, 'Background check sent what was waiting')
}

export function startBackgroundSweep(): void {
  const shared = globalThis as unknown as { backgroundSweepStarted?: boolean }
  if (shared.backgroundSweepStarted) return
  shared.backgroundSweepStarted = true
  const timer = setInterval(() => {
    runBackgroundSweep().catch((err) => logger.error({ err }, 'Background check failed'))
  }, SWEEP_EVERY_MS)
  timer.unref?.()
}
