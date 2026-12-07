import { demoDataAvailable, loadDemoData } from '@/lib/demo-data'
import { route } from '@/lib/route'

// GET /api/settings/demo-data: whether the demo can be loaded (only while there are no projects)
export const GET = route('superadmin', async () => Response.json({ success: true, data: { available: await demoDataAvailable() } }))

// POST /api/settings/demo-data: load three demo projects with sales, payments and inquiries
export const POST = route('superadmin', async ({ user }) => Response.json({ success: true, data: await loadDemoData(user.id) }, { status: 201 }))
