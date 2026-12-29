/**
 * The page someone asked for before they had to sign in, so signing in takes them there (a link in an e-mail). Only pages of this app
 * are taken: anything that could lead to another site, or back to a sign-in page, is refused. `next` is the name in the address.
 */
export const RETURN_PARAM = 'next'
const HERE = 'http://here.invalid'
const NOT_A_PAGE = /^\/(api|login|portal|license-expired|_next)(\/|$)/

export function safeReturnPath(value: unknown): string | null {
  if (typeof value !== 'string' || !value.startsWith('/') || value.length > 500) return null
  let url: URL
  try { url = new URL(value, HERE) } catch { return null }
  // Read the way a browser would: "//site", "/\site" and a tab between the slashes all mean another site. "/.//site" turns into "//site"
  if (url.origin !== HERE || url.pathname.startsWith('//') || url.pathname === '/' || NOT_A_PAGE.test(url.pathname)) return null
  return url.pathname + url.search
}

/** The sign-in page for someone who asked for `path`. */
export function loginPath(path: string): string {
  const back = safeReturnPath(path)
  return back && back !== '/dashboard' ? `/login?${new URLSearchParams({ [RETURN_PARAM]: back })}` : '/login'
}
