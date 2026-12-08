/** The sections of the Customer Portal, in order. `/portal?tab=<id>` opens one directly (a link from a message, the layout check). */
export const PORTAL_TABS = ['overview', 'construction', 'payments', 'ledger', 'documents'] as const
export type PortalTab = (typeof PORTAL_TABS)[number]

/** The tab named in the address, if it is one. */
export const portalTabOf = (value: unknown): PortalTab | undefined => PORTAL_TABS.find((t) => t === value)
