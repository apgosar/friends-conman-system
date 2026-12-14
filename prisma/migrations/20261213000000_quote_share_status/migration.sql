-- A quote sent while its PDF is still being made is sent in the background: its state is kept on the inquiry
ALTER TABLE "inquiries" ADD COLUMN "shareStatus" TEXT;
ALTER TABLE "inquiries" ADD COLUMN "shareError" TEXT;
ALTER TABLE "inquiries" ADD COLUMN "sharePending" JSONB;
ALTER TABLE "inquiries" ADD COLUMN "shareQueuedAt" TIMESTAMP(3);
