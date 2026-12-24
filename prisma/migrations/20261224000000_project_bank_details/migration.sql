-- The account buyers pay into, shown under How to pay in the Customer Portal (all four are filled in, or none)
ALTER TABLE "projects" ADD COLUMN "bankAccountName" TEXT;
ALTER TABLE "projects" ADD COLUMN "bankName" TEXT;
ALTER TABLE "projects" ADD COLUMN "bankAccountNumber" TEXT;
ALTER TABLE "projects" ADD COLUMN "bankIfsc" TEXT;
