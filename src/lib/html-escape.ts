/**
 * Escapes HTML special characters to prevent XSS when injecting
 * user-provided values into HTML templates.
 */
export function escapeHtml(str: string): string {
  return str
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#039;')
}

/** A link in an e-mail that looks like a button. */
export const emailButton = (href: string, label: string): string =>
  `<a href="${escapeHtml(href)}" style="display:inline-block;padding:8px 16px;background:#0F2A4A;color:#fff;text-decoration:none;border-radius:4px;font-size:13px">${escapeHtml(label)}</a>`
