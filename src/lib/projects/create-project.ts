import type { Prisma } from '@prisma/client'
import { prisma } from '@/lib/db'
import { DEFAULT_OTHER_CHARGES } from '@/lib/other-charges'

/**
 * Create a project. A new project starts with the standard other charges of the sale agreement; they can be changed on its
 * edit page. Anything left out of `data` takes the column default (see lib/pricing.ts).
 */
export async function createProject(data: Prisma.ProjectUncheckedCreateInput) {
  const project = await prisma.project.create({ data })
  await prisma.projectCharge.createMany({ data: DEFAULT_OTHER_CHARGES.map((c, i) => ({ projectId: project.id, name: c.name, amountType: c.amountType, amount: c.amount, appliesTo: c.appliesTo, sequence: i })) })
  return project
}
