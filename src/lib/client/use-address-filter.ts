'use client'

import { useTransition } from 'react'
import { usePathname, useRouter, useSearchParams } from 'next/navigation'

/**
 * Filters that live in the address (?q=…&project=…), so a filtered page can be bookmarked, shared or refreshed; the page
 * itself does the filtering on the server. An empty value takes the filter out of the address, and the others stay.
 */
export function useAddressFilter() {
  const router = useRouter()
  const pathname = usePathname()
  const params = useSearchParams()
  const [pending, startTransition] = useTransition()

  const set = (next: Record<string, string>) => {
    const search = new URLSearchParams(params.toString())
    for (const [key, value] of Object.entries(next)) {
      if (value) search.set(key, value)
      else search.delete(key)
    }
    const qs = search.toString()
    startTransition(() => router.replace(qs ? `${pathname}?${qs}` : pathname, { scroll: false }))
  }

  return { get: (key: string) => params.get(key) ?? '', set, pending }
}
