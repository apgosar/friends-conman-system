/** A link from the dashboard keeps the project chosen there: "/receivables?bucket=1-7" -> "/receivables?bucket=1-7&project=…" */
export const inProject = (href: string, projectId?: string | null): string =>
  projectId ? `${href}${href.includes('?') ? '&' : '?'}project=${encodeURIComponent(projectId)}` : href
