-- A sale that ended: cancelled, or closed because the buyer switched to another unit. The sale's own status is CANCELLED either way,
-- so everything that leaves out cancelled sales leaves these out too
CREATE TABLE "sale_closures" (
    "id" TEXT NOT NULL,
    "saleId" TEXT NOT NULL,
    "kind" TEXT NOT NULL,
    "closedOn" TIMESTAMP(3) NOT NULL,
    "reason" TEXT NOT NULL,
    "note" TEXT,
    "refundPrincipal" DECIMAL(15,2) NOT NULL DEFAULT 0,
    "refundGst" DECIMAL(15,2) NOT NULL DEFAULT 0,
    "newSaleId" TEXT,
    "closedById" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "sale_closures_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "sale_closures_kind_check" CHECK ("kind" IN ('CANCELLED', 'SWITCHED')),
    -- A switch always has the sale it went to, a cancellation never
    CONSTRAINT "sale_closures_new_sale_check" CHECK (("kind" = 'SWITCHED') = ("newSaleId" IS NOT NULL)),
    CONSTRAINT "sale_closures_refund_check" CHECK ("refundPrincipal" >= 0 AND "refundGst" >= 0)
);
CREATE UNIQUE INDEX "sale_closures_saleId_key" ON "sale_closures"("saleId");
CREATE UNIQUE INDEX "sale_closures_newSaleId_key" ON "sale_closures"("newSaleId");
CREATE INDEX "sale_closures_kind_idx" ON "sale_closures"("kind");
ALTER TABLE "sale_closures" ADD CONSTRAINT "sale_closures_saleId_fkey" FOREIGN KEY ("saleId") REFERENCES "sales"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "sale_closures" ADD CONSTRAINT "sale_closures_newSaleId_fkey" FOREIGN KEY ("newSaleId") REFERENCES "sales"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- Money paid back to a buyer after a sale was closed
CREATE TABLE "refunds" (
    "id" TEXT NOT NULL,
    "saleId" TEXT NOT NULL,
    "refundNumber" TEXT NOT NULL,
    "kind" TEXT NOT NULL,
    "amount" DECIMAL(15,2) NOT NULL,
    "refundDate" TIMESTAMP(3) NOT NULL,
    "mode" TEXT NOT NULL,
    "referenceNumber" TEXT,
    "bankName" TEXT,
    "remark" TEXT,
    "recordedById" TEXT NOT NULL,
    "deletedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "refunds_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "refunds_kind_check" CHECK ("kind" IN ('PRINCIPAL', 'GST')),
    CONSTRAINT "refunds_amount_check" CHECK ("amount" > 0)
);
CREATE UNIQUE INDEX "refunds_refundNumber_key" ON "refunds"("refundNumber");
CREATE INDEX "refunds_saleId_idx" ON "refunds"("saleId");
CREATE INDEX "refunds_refundDate_idx" ON "refunds"("refundDate");
CREATE INDEX "refunds_deletedAt_idx" ON "refunds"("deletedAt");
ALTER TABLE "refunds" ADD CONSTRAINT "refunds_saleId_fkey" FOREIGN KEY ("saleId") REFERENCES "sales"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- A payment carried to the sale of the unit the buyer switched to: which payment it stands for
ALTER TABLE "payments" ADD COLUMN "movedFromId" TEXT;
CREATE INDEX "payments_movedFromId_idx" ON "payments"("movedFromId");
ALTER TABLE "payments" ADD CONSTRAINT "payments_movedFromId_fkey" FOREIGN KEY ("movedFromId") REFERENCES "payments"("id") ON DELETE NO ACTION ON UPDATE NO ACTION;
