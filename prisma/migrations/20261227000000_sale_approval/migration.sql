-- Approval of new sales, switched on per project (off for every project that exists)
ALTER TABLE "projects" ADD COLUMN "saleApproval" BOOLEAN NOT NULL DEFAULT false;

-- Where a person of the office gets a WhatsApp message when a sale waits for them, or was decided
ALTER TABLE "users" ADD COLUMN "whatsappNumber" TEXT;

-- A new sale waiting for an administrator. It is not a sale yet, so nothing that counts sales sees it
CREATE TABLE "sale_requests" (
    "id" TEXT NOT NULL,
    "projectId" TEXT NOT NULL,
    "unitId" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'WAITING',
    "version" INTEGER NOT NULL DEFAULT 1,
    "agreementValue" DECIMAL(15,2) NOT NULL,
    "form" TEXT,
    "note" TEXT,
    "createdById" TEXT NOT NULL,
    "checkedById" TEXT,
    "checkedAt" TIMESTAMP(3),
    "saleId" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "sale_requests_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "sale_requests_status_check" CHECK ("status" IN ('WAITING', 'SENT_BACK', 'APPROVED', 'REJECTED', 'WITHDRAWN')),
    -- Buyers' details stay only while the request is open
    CONSTRAINT "sale_requests_form_check" CHECK (("form" IS NOT NULL) = ("status" IN ('WAITING', 'SENT_BACK')))
);
CREATE UNIQUE INDEX "sale_requests_saleId_key" ON "sale_requests"("saleId");
CREATE INDEX "sale_requests_projectId_idx" ON "sale_requests"("projectId");
CREATE INDEX "sale_requests_unitId_idx" ON "sale_requests"("unitId");
CREATE INDEX "sale_requests_status_idx" ON "sale_requests"("status");
-- One open request per unit (as sales_one_active_per_unit does for sales)
CREATE UNIQUE INDEX "sale_requests_one_open_per_unit" ON "sale_requests"("unitId") WHERE "status" IN ('WAITING', 'SENT_BACK');
ALTER TABLE "sale_requests" ADD CONSTRAINT "sale_requests_projectId_fkey" FOREIGN KEY ("projectId") REFERENCES "projects"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "sale_requests" ADD CONSTRAINT "sale_requests_unitId_fkey" FOREIGN KEY ("unitId") REFERENCES "units"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "sale_requests" ADD CONSTRAINT "sale_requests_saleId_fkey" FOREIGN KEY ("saleId") REFERENCES "sales"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- The parking spaces kept for it
ALTER TABLE "parking_slots" ADD COLUMN "requestId" TEXT;
CREATE INDEX "parking_slots_requestId_idx" ON "parking_slots"("requestId");
ALTER TABLE "parking_slots" ADD CONSTRAINT "parking_slots_requestId_fkey" FOREIGN KEY ("requestId") REFERENCES "sale_requests"("id") ON DELETE SET NULL ON UPDATE CASCADE;
