// Ordering text the way people read it. Pure: safe in server and client code.

/** Numbers in the text sort as numbers: "SHOP NO 2" before "SHOP NO 10", "A-504" before "A-1001". Case is ignored. */
export const compareText = (a: string, b: string) => a.localeCompare(b, undefined, { numeric: true, sensitivity: 'base' })

/**
 * Units in number order (see compareText). The database sorts unit numbers as plain text ("SHOP NO 10" before "SHOP NO 2"),
 * so sort a list of units with this after reading it.
 */
export const byUnitNumber = (a: { unitNumber: string }, b: { unitNumber: string }) => compareText(a.unitNumber, b.unitNumber)
