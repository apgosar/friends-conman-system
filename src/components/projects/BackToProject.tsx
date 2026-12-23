import { BackLink } from '@/components/ui'

/** "Back to Project" on every project sub-page: the kit's BackLink, last of the page's actions. */
export default function BackToProject({ projectId }: { projectId: string }) {
  return <BackLink href={`/projects/${projectId}`}>Back to Project</BackLink>
}
