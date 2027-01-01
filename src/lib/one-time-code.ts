/** The one-time code a customer signs in with (sent on WhatsApp). Safe to import in the browser; the checks are in lib/portal/otp.ts. */
export const CODE_LENGTH = 6
export const CODE_TTL_MINUTES = 5

/**
 * The code in a copied text: "123456", "123 456", or the whole WhatsApp message. Empty when there is none, so a copied
 * mobile number is not taken for a code.
 */
export function codeFromText(text: string): string {
  const run = text.match(/\d+/g)?.find((digits) => digits.length === CODE_LENGTH)
  if (run) return run
  const digits = text.replace(/\D/g, '')
  return digits.length === CODE_LENGTH ? digits : ''
}
