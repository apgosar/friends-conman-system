import TopNav from '@/components/layout/TopNav'
import ImportProject from '@/components/projects/ImportProject'
import { BackLink, PageHeader } from '@/components/ui'

export default function ImportProjectPage() {
  return (
    <>
      <TopNav title="Import a project" subtitle="Bring in a project from another server" />
      <div className="admin-content">
        <PageHeader
          subtitle="Move a project, with its sales and documents, from another Neev CMS server to this one"
          actions={<BackLink href="/projects">Back to Projects</BackLink>}
        />
        <ImportProject />
      </div>
    </>
  )
}
