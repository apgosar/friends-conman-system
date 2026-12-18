import { notFound } from 'next/navigation'
import { prisma } from '@/lib/db'
import { auth } from '@/lib/auth'
import { can } from '@/lib/authz'
import TopNav from '@/components/layout/TopNav'
import BackToProject from '@/components/projects/BackToProject'
import UnitTypesPanel from '@/components/structure/UnitTypesPanel'
import StructureBuilder from '@/components/structure/StructureBuilder'
import ExcelImport from '@/components/structure/ExcelImport'
import UnitsTable from '@/components/structure/UnitsTable'
import type { StructureUnit, UnitTypeRow, WingRow } from '@/components/structure/ui'
import { activeSale } from '@/lib/soft-delete'
import { byUnitNumber } from '@/lib/sort'
import { Alert, ButtonLink, PageHeader } from '@/components/ui'
import { stripWingPrefix, type NumberingFormat } from '@/lib/building-structure'

export default async function ProjectStructurePage(props: PageProps<'/projects/[id]/structure'>) {
  const { id } = await props.params
  const { new: isNew } = await props.searchParams

  const [session, project] = await Promise.all([
    auth(),
    prisma.project.findUnique({
      where: { id },
      include: {
        unitTypes: { orderBy: { name: 'asc' }, include: { _count: { select: { units: true } } } },
        wings: {
          orderBy: { name: 'asc' },
          include: {
            floors: {
              orderBy: { floorNumber: 'asc' },
              include: {
                units: {
                  orderBy: { unitNumber: 'asc' },
                  include: { unitType: { select: { name: true } }, _count: { select: { sales: { where: activeSale }, inquiries: true } } },
                },
              },
            },
          },
        },
      },
    }),
  ])
  if (!project) notFound()
  for (const w of project.wings) for (const f of w.floors) f.units.sort(byUnitNumber) // SHOP NO 2 before SHOP NO 10

  const canEdit = can(session?.user?.role, 'admin')

  const types: UnitTypeRow[] = project.unitTypes.map((t) => ({
    id: t.id, category: t.category as UnitTypeRow['category'], name: t.name, configuration: t.configuration, carpetAreaSqft: t.carpetAreaSqft, builtupAreaSqft: t.builtupAreaSqft,
    basePricePerSqft: t.basePricePerSqft, floorPlanUrl: t.floorPlanUrl, unitCount: t._count.units,
  }))
  const wings: WingRow[] = project.wings.map((w) => ({ id: w.id, name: w.name, floors: w.floors.filter((f) => f.units.length > 0).length, units: w.floors.reduce((s, f) => s + f.units.length, 0) }))
  const units: StructureUnit[] = project.wings.flatMap((w) =>
    w.floors.flatMap((f) =>
      f.units.map((u) => ({
        id: u.id, category: u.category, unitNumber: u.unitNumber, wingId: w.id, wingName: w.name, floorNumber: f.floorNumber, unitTypeId: u.unitTypeId,
        typeName: u.unitType?.name ?? null, configuration: u.configuration, carpetAreaSqft: u.carpetAreaSqft, builtupAreaSqft: u.builtupAreaSqft,
        basePricePerSqft: u.basePricePerSqft, status: u.status, statusManual: u.statusManual, bookedByName: u.bookedByName, bookedByMobile: u.bookedByMobile, hasSale: u._count.sales > 0, inquiryCount: u._count.inquiries,
      })),
    ),
  )

  // How the flats already there are numbered, so floors added later match: A-101, A101 or 101
  const firstFlat = units.find((u) => u.category === 'FLAT')
  const firstCore = firstFlat ? stripWingPrefix(firstFlat.unitNumber, firstFlat.wingName) : null
  const existingNumbering: NumberingFormat | undefined = !firstFlat ? undefined : firstCore === null ? 'FNN' : firstFlat.unitNumber.endsWith(`-${firstCore}`) ? 'W-FNN' : 'WFNN'

  return (
    <>
      <TopNav title="Building Setup" subtitle={project.name} />
      <div className="admin-content">
        <PageHeader subtitle={project.singleWing ? `Define the floors and units of ${project.name}` : `Define the wings, floors and units of ${project.name}`} actions={<BackToProject projectId={id} />} />

        {isNew && (
          <Alert variant="success" className="mb-6" title="Project created">
            <div className="flex justify-between items-center gap-3 wrap">
              <span>Next, describe the building so units can be quoted and sold. You can also do this later.</span>
              <ButtonLink href={`/projects/${id}`} size="sm">Skip for now</ButtonLink>
            </div>
          </Alert>
        )}

        {!canEdit ? (
          <Alert variant="info">Only administrators can change a project’s building structure</Alert>
        ) : (
          <>
            <UnitTypesPanel projectId={id} types={types} />
            <StructureBuilder key={String(project.singleWing)} projectId={id} types={types} existingWings={wings} existingNumbering={existingNumbering} singleWing={project.singleWing} />
            <ExcelImport projectId={id} />
            <UnitsTable projectId={id} units={units} wings={wings} types={types} singleWing={project.singleWing} />
          </>
        )}
      </div>
    </>
  )
}
