-- The lowest price a project sells at, for flats and for shops and offices: per sq ft of carpet area, and as an agreement value. Empty = no minimum, which is what every existing project starts with.
ALTER TABLE "projects" ADD COLUMN "minRateResidential" DECIMAL(15,2);
ALTER TABLE "projects" ADD COLUMN "minValueResidential" DECIMAL(15,2);
ALTER TABLE "projects" ADD COLUMN "minRateCommercial" DECIMAL(15,2);
ALTER TABLE "projects" ADD COLUMN "minValueCommercial" DECIMAL(15,2);
