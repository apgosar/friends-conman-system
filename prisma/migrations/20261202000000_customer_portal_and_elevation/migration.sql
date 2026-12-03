-- Proposed 2D building render + vertical calibration markers on Project, and WhatsApp OTP codes for the Customer Portal (/portal)
ALTER TABLE "projects" ADD COLUMN "elevationImageUrl" TEXT,
ADD COLUMN "elevationPlinthPercent" DOUBLE PRECISION NOT NULL DEFAULT 85,
ADD COLUMN "elevationRoofPercent" DOUBLE PRECISION NOT NULL DEFAULT 10;

CREATE TABLE "portal_otps" (
    "id" TEXT NOT NULL,
    "phone" TEXT NOT NULL,
    "codeHash" TEXT NOT NULL,
    "attempts" INTEGER NOT NULL DEFAULT 0,
    "expiresAt" TIMESTAMP(3) NOT NULL,
    "consumedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "portal_otps_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "portal_otps_phone_createdAt_idx" ON "portal_otps"("phone", "createdAt");
