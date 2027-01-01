import { describe, it, expect } from 'vitest'
import { canAccessPath, can, mayEnterSale } from '@/lib/authz'

describe('who may open what', () => {
  it('lets only a Super Admin add or import a project and set up its building', () => {
    for (const path of ['/projects/new', '/projects/import', '/projects/p1/structure', '/projects/p1/structure/anything']) {
      expect(canAccessPath('SUPER_ADMIN', path)).toBe(true)
      for (const role of ['ADMIN', 'SALES', 'VIEWER']) expect(canAccessPath(role, path)).toBe(false)
    }
  })
  it('still lets an admin work with the rest of a project and start a sale', () => {
    for (const path of ['/projects/p1', '/projects/p1/edit', '/projects/p1/payment-plan', '/sales/new']) expect(canAccessPath('ADMIN', path)).toBe(true)
  })
  it('lets Sales enter a sale only where an administrator approves it, and never a Viewer', () => {
    expect([mayEnterSale('SALES', false), mayEnterSale('SALES', true)]).toEqual([false, true])
    expect([mayEnterSale('VIEWER', false), mayEnterSale('VIEWER', true)]).toEqual([false, false])
    expect([mayEnterSale('ADMIN', false), mayEnterSale('ADMIN', true)]).toEqual([true, true])
    for (const path of ['/sales/new', '/sales/approvals', '/sales/approvals/r1/edit']) {
      expect(canAccessPath('SALES', path)).toBe(true) // the page itself turns them away when no project asks for approval
      expect(canAccessPath('VIEWER', path)).toBe(false)
    }
  })
  it('lets Sales preview a document of a sale, which they may also download, but not a Viewer', () => {
    for (const role of ['SUPER_ADMIN', 'ADMIN', 'SALES']) expect(canAccessPath(role, '/documents/preview')).toBe(true)
    expect(canAccessPath('VIEWER', '/documents/preview')).toBe(false)
  })
  it('keeps the superadmin permission to the Super Admin', () => {
    expect(can('SUPER_ADMIN', 'superadmin')).toBe(true)
    expect(can('ADMIN', 'superadmin')).toBe(false)
  })
})

describe('the money of the business on the dashboard', () => {
  it('is for everyone but Sales', () => {
    for (const role of ['SUPER_ADMIN', 'ADMIN', 'VIEWER']) expect(can(role, 'finance')).toBe(true)
    expect(can('SALES', 'finance')).toBe(false)
  })
  it('does not close the dashboard itself to Sales', () => {
    expect(canAccessPath('SALES', '/dashboard')).toBe(true)
  })
})

describe('waiving interest', () => {
  it('is for Admin and Super Admin: Sales and Viewer cannot', () => {
    expect(can('SUPER_ADMIN', 'admin')).toBe(true)
    expect(can('ADMIN', 'admin')).toBe(true)
    expect(can('SALES', 'admin')).toBe(false)
    expect(can('VIEWER', 'admin')).toBe(false)
  })
})
