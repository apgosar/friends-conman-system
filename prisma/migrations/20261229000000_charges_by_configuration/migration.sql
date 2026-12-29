-- An other charge can be for one configuration only (1BHK, 2BHK...), and can carry GST. Existing charges keep applying to all, without GST.
ALTER TABLE "project_charges" ADD COLUMN "configuration" TEXT;
ALTER TABLE "project_charges" ADD COLUMN "gstPercent" DOUBLE PRECISION NOT NULL DEFAULT 0;
