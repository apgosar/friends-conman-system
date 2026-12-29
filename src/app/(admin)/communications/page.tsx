import CommunicationsScreen from '@/components/comms/CommunicationsScreen'
import { chooseProject } from '@/lib/project-choice'

/** ?status=FAILED opens on the failed messages, ?project=… on one project's (both used by the dashboard). */
export default async function CommunicationsPage(props: PageProps<'/communications'>) {
  const { status, project } = await props.searchParams // a promise in this version of Next.js
  const { projects, projectId } = await chooseProject(project)
  return <CommunicationsScreen projects={projects} projectId={projectId} initialStatus={typeof status === 'string' ? status : undefined} />
}
