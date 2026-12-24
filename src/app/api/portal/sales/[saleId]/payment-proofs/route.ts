import crypto from 'crypto'
import { prisma } from '@/lib/db'
import { fail } from '@/lib/errors'
import { fileTypeOf } from '@/lib/file-type'
import { PROOF_FOLDER, PROOF_MAX_BYTES, PROOF_TOO_LARGE, PROOF_WRONG_TYPE, ProofKindSchema } from '@/lib/payment-proofs'
import { portalRoute } from '@/lib/portal/auth'
import { rateLimitExceeded, uploadRateLimit } from '@/lib/rate-limit'
import { uploadFile } from '@/lib/storage'

// POST /api/portal/sales/[saleId]/payment-proofs, multipart/form-data: kind (PRINCIPAL | GST), file.
// The buyer's proof of a payment. It changes no amount: the office checks it and records the payment.
export const POST = portalRoute<{ saleId: string }>(async ({ req, params, portal, requireOwnedSale }) => {
  const owned = requireOwnedSale(params.saleId)
  const limit = await uploadRateLimit(req, `portal:${portal.phone}`)
  if (!limit.ok) return rateLimitExceeded(limit.reset)

  const form = await req.formData().catch(() => { throw fail('invalid', PROOF_TOO_LARGE) }) // a file over the server's limit arrives cut short
  const kind = ProofKindSchema.safeParse(form.get('kind'))
  if (!kind.success) throw fail('invalid', kind.error.issues[0].message)
  const file = form.get('file')
  if (!(file instanceof File) || file.size === 0) throw fail('invalid', 'Choose the file to send')
  if (file.size > PROOF_MAX_BYTES) throw fail('invalid', PROOF_TOO_LARGE)
  const buffer = Buffer.from(await file.arrayBuffer())
  const type = fileTypeOf(buffer)
  if (!type || type.ext === 'webp') throw fail('invalid', PROOF_WRONG_TYPE)

  const fileUrl = await uploadFile({ buffer, mimeType: type.mime, folder: PROOF_FOLDER, fileName: `${crypto.randomUUID()}.${type.ext}` })
  const proof = await prisma.paymentProof.create({ data: { saleId: owned.saleId, buyerId: owned.buyerId, kind: kind.data, fileUrl }, select: { id: true } })
  return Response.json({ success: true, data: proof }, { status: 201 })
})
