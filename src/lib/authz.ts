/**
 * Authorization policy: who may do what. One table, used by the API route guards, the proxy (page access) and the
 * sidebar, so a menu item is hidden exactly when its page and API would refuse the user.
 * Edge-safe: no server-only imports (the route guard that needs the session lives in lib/guard.ts).
 */
import { type Role, normalizeRole } from '@/lib/roles'

export const PERMISSIONS = {
  /** Any signed-in user. */
  any: ['SUPER_ADMIN', 'ADMIN', 'SALES', 'VIEWER'],
  /** Anyone who works with customers: may work with a sale's documents. Not read-only viewers. */
  staff: ['SUPER_ADMIN', 'ADMIN', 'SALES'],
  /** The money of the business on the dashboard: to collect, late, received. Everyone but Sales. */
  finance: ['SUPER_ADMIN', 'ADMIN', 'VIEWER'],
  /** Create / change business records: projects, sales, payments, documents, communications, reports. */
  admin: ['SUPER_ADMIN', 'ADMIN'],
  /** Users, settings, audit log, deleting sales, adding companies and projects, and building setup. */
  superadmin: ['SUPER_ADMIN'],
} as const satisfies Record<string, readonly Role[]>

export type Permission = keyof typeof PERMISSIONS

export const can = (role: unknown, permission: Permission): boolean =>
  (PERMISSIONS[permission] as readonly Role[]).includes(normalizeRole(role))

/**
 * Who may enter a new sale: an administrator, and anyone on the staff where the project's new sales wait for approval
 * (`Project.saleApproval`), because an administrator checks what they enter.
 */
export const mayEnterSale = (role: unknown, saleApproval: boolean): boolean => can(role, saleApproval ? 'staff' : 'admin')

/**
 * Approving an update of an on-prem server is narrower than a role: only the Super Admin whose e-mail the server's
 * operator named (UPDATE_APPROVER_EMAIL). Nobody may when no address is named.
 */
export const mayApproveUpdates = (user: { role: unknown; email: string }, approverEmail: string | undefined): boolean => {
  const named = approverEmail?.trim().toLowerCase()
  return !!named && can(user.role, 'superadmin') && user.email.trim().toLowerCase() === named
}

/**
 * Pages that need more than a signed-in user. First match wins; everything not listed is open to any signed-in user.
 * (The API routes behind these pages enforce their own permission as well; this is what stops a read-only user
 * simply typing the URL, which used to work because only the sidebar hid the links.)
 */
const PAGE_RULES: ReadonlyArray<readonly [RegExp, Permission]> = [
  [/^\/(users|audit|settings)(\/|$)/, 'superadmin'],
  [/^\/(reports|communications|escalations|companies)(\/|$)/, 'admin'],
  [/^\/documents(\/|$)/, 'staff'], // the preview of a sale's document: for whoever may download the file
  [/^\/projects\/(new|import)(\/|$)/, 'superadmin'],
  [/^\/projects\/[^/]+\/structure(\/|$)/, 'superadmin'],
  [/^\/sales\/(new|approvals)(\/|$)/, 'staff'], // New Sale turns away a Sales user when no project's new sales wait for approval
  [/^\/projects\/[^/]+\/(edit|templates\/new|payment-plan)(\/|$)/, 'admin'],
  [/^\/sales\/[^/]+\/documents(\/|$)/, 'staff'],
  [/^\/account(\/|$)/, 'any'],
]

export function requiredPermissionForPath(pathname: string): Permission {
  for (const [pattern, permission] of PAGE_RULES) if (pattern.test(pathname)) return permission
  return 'any'
}

export const canAccessPath = (role: unknown, pathname: string): boolean => can(role, requiredPermissionForPath(pathname))

/** Files and generated documents that are opened by a link: what each of their API routes asks for. Anything else is open to all. */
const FILE_RULES: ReadonlyArray<readonly [RegExp, Permission]> = [
  [/^\/api\/documents\/preview\/ledger(\?|$)/, 'any'],
  [/^\/api\/documents\/preview\//, 'admin'],
  [/^\/api\/(files|documents)\//, 'staff'],
]

/** Whether a link to a file works for this person. Show the link only then. */
export const canOpenFile = (role: unknown, path: string): boolean => can(role, FILE_RULES.find(([pattern]) => pattern.test(path))?.[1] ?? 'any')

/** Where to send someone who asked for a page they may not open. */
export const FALLBACK_PATH = '/projects'
