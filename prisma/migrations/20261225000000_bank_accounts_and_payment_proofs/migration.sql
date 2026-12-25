-- Principal and GST are paid into different accounts, so a project has a list of accounts, each with what is paid into it
CREATE TABLE "project_bank_accounts" (
    "id" TEXT NOT NULL,
    "projectId" TEXT NOT NULL,
    "paidInto" TEXT NOT NULL,
    "accountName" TEXT NOT NULL,
    "bankName" TEXT NOT NULL,
    "accountNumber" TEXT NOT NULL,
    "ifsc" TEXT NOT NULL,
    "sequence" INTEGER NOT NULL DEFAULT 0,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "project_bank_accounts_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "project_bank_accounts_paid_into_check" CHECK ("paidInto" IN ('PRINCIPAL', 'GST', 'BOTH'))
);
CREATE INDEX "project_bank_accounts_projectId_idx" ON "project_bank_accounts"("projectId");
ALTER TABLE "project_bank_accounts" ADD CONSTRAINT "project_bank_accounts_projectId_fkey" FOREIGN KEY ("projectId") REFERENCES "projects"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- The one account a project had is kept, used for both as before
INSERT INTO "project_bank_accounts" ("id", "projectId", "paidInto", "accountName", "bankName", "accountNumber", "ifsc")
SELECT gen_random_uuid()::text, "id", 'BOTH', "bankAccountName", "bankName", "bankAccountNumber", "bankIfsc" FROM "projects"
WHERE "bankAccountName" IS NOT NULL AND "bankName" IS NOT NULL AND "bankAccountNumber" IS NOT NULL AND "bankIfsc" IS NOT NULL;

ALTER TABLE "projects" DROP COLUMN "bankAccountName", DROP COLUMN "bankName", DROP COLUMN "bankAccountNumber", DROP COLUMN "bankIfsc";

-- A buyer's proof of a payment (a screenshot or bank slip), sent from the Customer Portal and checked by the office
CREATE TABLE "payment_proofs" (
    "id" TEXT NOT NULL,
    "saleId" TEXT NOT NULL,
    "buyerId" TEXT,
    "kind" TEXT NOT NULL,
    "fileUrl" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'SENT',
    "reason" TEXT,
    "receiptNumber" TEXT,
    "checkedById" TEXT,
    "checkedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "payment_proofs_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "payment_proofs_kind_check" CHECK ("kind" IN ('PRINCIPAL', 'GST')),
    CONSTRAINT "payment_proofs_status_check" CHECK ("status" IN ('SENT', 'RECORDED', 'REJECTED'))
);
CREATE INDEX "payment_proofs_saleId_idx" ON "payment_proofs"("saleId");
CREATE INDEX "payment_proofs_status_idx" ON "payment_proofs"("status");
ALTER TABLE "payment_proofs" ADD CONSTRAINT "payment_proofs_saleId_fkey" FOREIGN KEY ("saleId") REFERENCES "sales"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "payment_proofs" ADD CONSTRAINT "payment_proofs_buyerId_fkey" FOREIGN KEY ("buyerId") REFERENCES "buyers"("id") ON DELETE SET NULL ON UPDATE CASCADE;
