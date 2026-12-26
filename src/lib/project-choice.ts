import { prisma } from '@/lib/db'

/**
 * The project a page is narrowed to (?project=… in its address, picked with ProjectFilter), and all the projects to pick
 * from. An address that names no project, or one that does not exist, means all projects.
 */
export async function chooseProject(param: string | string[] | undefined) {
  const projects = await prisma.project.findMany({ select: { id: true, name: true }, orderBy: { name: 'asc' } })
  return { projects, projectId: projects.find((p) => p.id === param)?.id }
}
