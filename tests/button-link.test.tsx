import { describe, expect, it } from 'vitest'
import Link from 'next/link'
import { ButtonLink } from '@/components/ui/Button'

// next/link loads its target in advance (only in a production build, so nothing shows it while developing)
describe('ButtonLink', () => {
  it('is a plain link for a file, so opening a page never downloads the files it links to', () => {
    const link = ButtonLink({ href: '/api/files/payment-proofs%2Fa.png', target: '_blank', rel: 'noreferrer', size: 'sm', children: 'View' })
    expect(link.type).toBe('a')
    expect(link.props).toMatchObject({ href: '/api/files/payment-proofs%2Fa.png', target: '_blank', rel: 'noreferrer', className: 'btn btn-secondary btn-sm' })
  })

  it('is a next/link for a screen', () => {
    expect(ButtonLink({ href: '/sales', children: 'Sales' }).type).toBe(Link)
  })
})
