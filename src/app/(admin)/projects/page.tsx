import { Check, Plus } from 'lucide-react'
import { prisma } from '@/lib/db'
import Link from 'next/link'
import TopNav from '@/components/layout/TopNav'
import { formatDate } from '@/lib/format'
import { activeSale } from '@/lib/soft-delete'
import { auth } from '@/lib/auth'
import { can } from '@/lib/authz'
import { Badge, ButtonLink, Card, EmptyState, PageHeader, StatusBadge } from '@/components/ui'
import { showsProjectType } from '@/lib/status'
import { lastCompletedMilestone, progressLabel } from '@/lib/milestones'

async function getProjects() {
  return prisma.project.findMany({
    include: {
      _count: { select: { sales: { where: activeSale } } },
      wings: true,
      milestones: { where: { status: 'COMPLETED' }, select: { name: true, status: true, sequence: true } },
    },
    orderBy: { createdAt: 'desc' },
  })
}

export default async function ProjectsPage() {
  const projects = await getProjects()
  const canAddProject = can((await auth())?.user?.role, 'superadmin') // only an App Developer adds a project

  return (
    <>
      <TopNav title="All Projects" subtitle={`${projects.length} project${projects.length !== 1 ? 's' : ''} total`} />
      <div className="admin-content">
        <PageHeader
          actions={canAddProject ? (
            <>
              <ButtonLink href="/projects/import">Import Project</ButtonLink>
              <ButtonLink href="/projects/new" variant="primary" id="new-project-btn"><Plus /> New Project</ButtonLink>
            </>
          ) : undefined}
        />

        {projects.length === 0 ? (
          <Card>
            <EmptyState title="No projects yet">
              <p className="mb-4">{canAddProject ? 'Create your first project to get started' : 'An App Developer needs to create the first project'}</p>
              {canAddProject && <ButtonLink href="/projects/new" variant="primary">Create Project</ButtonLink>}
            </EmptyState>
          </Card>
        ) : (
          <div className="grid grid-3 gap-4">
            {projects.map((project) => (
              <Link key={project.id} href={`/projects/${project.id}`} className="card card-hover card-link">
                <div className="flex gap-2 mb-4 wrap">
                  {showsProjectType(project.type) && <StatusBadge kind="projectType" status={project.type} />}
                  {(() => { const last = lastCompletedMilestone(project.milestones); return <Badge variant={last ? 'success' : 'muted'}>{progressLabel(last)}</Badge> })()}
                </div>
                <h3 className="mb-1 text-md">{project.name}</h3>
                <p className="text-sm text-muted mb-4">{project.city}, {project.state}</p>
                <div className="divider" />
                <div className="grid grid-3 gap-2">
                  {/* A single-wing project has no wings to count */}
                  <div className="text-center"><div className="font-bold text-lg">{project.singleWing ? project.wings.reduce((n, w) => n + w.totalFloors, 0) : project.wings.length}</div><div className="text-xs text-muted">{project.singleWing ? 'Floors' : 'Wings'}</div></div>
                  <div className="text-center"><div className="font-bold text-lg">{project._count.sales}</div><div className="text-xs text-muted">Sales</div></div>
                  <div className="text-center">
                    <div className={`font-bold text-lg ${project.reraNumber ? 'text-success' : 'text-muted'}`}>{project.reraNumber ? <Check aria-label="Registered" /> : '—'}</div>
                    <div className="text-xs text-muted">RERA</div>
                  </div>
                </div>
                {project.expectedCompletion && <div className="mt-3 text-sm text-muted">Expected: {formatDate(project.expectedCompletion)}</div>}
              </Link>
            ))}
          </div>
        )}
      </div>
    </>
  )
}
