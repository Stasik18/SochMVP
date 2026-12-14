CREATE TYPE "WorkshopMovementDayStatus" AS ENUM ('DRAFT', 'REVIEW_REQUIRED', 'CONFIRMED', 'CANCELLED');
CREATE TYPE "WorkshopCalculationType" AS ENUM ('STANDARD', 'TONGUE');
CREATE TYPE "WorkshopMovementAuditAction" AS ENUM ('ROW_ADDED', 'ROW_UPDATED', 'ROW_DELETED', 'CONFIRMED', 'CONFIRMED_EDIT', 'CANCELLED');

CREATE TABLE "WorkshopProduct" (
    "id" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "calculationType" "WorkshopCalculationType" NOT NULL,
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "sortOrder" INTEGER NOT NULL DEFAULT 0,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "WorkshopProduct_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "WorkshopMovementDay" (
    "id" TEXT NOT NULL,
    "date" DATE NOT NULL,
    "status" "WorkshopMovementDayStatus" NOT NULL DEFAULT 'DRAFT',
    "createdById" TEXT NOT NULL,
    "confirmedById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    "confirmedAt" TIMESTAMP(3),
    CONSTRAINT "WorkshopMovementDay_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "WorkshopMovementRow" (
    "id" TEXT NOT NULL,
    "dayId" TEXT NOT NULL,
    "productId" TEXT NOT NULL,
    "rowNumber" INTEGER NOT NULL,
    "calculationType" "WorkshopCalculationType" NOT NULL,
    "inputGross" DECIMAL(12,3),
    "tareWeight" DECIMAL(12,3),
    "injectorGross" DECIMAL(12,3),
    "massageGross" DECIMAL(12,3),
    "inputNet" DECIMAL(12,3),
    "massageNet" DECIMAL(12,3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "WorkshopMovementRow_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "WorkshopMovementRow_rowNumber_check" CHECK ("rowNumber" > 0),
    CONSTRAINT "WorkshopMovementRow_weight_values_check" CHECK (
      (
        "calculationType" = 'STANDARD'
        AND "inputGross" IS NOT NULL AND "inputGross" >= 0
        AND "tareWeight" IS NOT NULL AND "tareWeight" >= 0
        AND "injectorGross" IS NOT NULL AND "injectorGross" >= 0
        AND "massageGross" IS NOT NULL AND "massageGross" >= 0
        AND "inputGross" > "tareWeight"
        AND "injectorGross" > "tareWeight"
        AND "massageGross" >= "tareWeight"
        AND "inputNet" IS NULL AND "massageNet" IS NULL
      )
      OR
      (
        "calculationType" = 'TONGUE'
        AND "inputNet" IS NOT NULL AND "inputNet" > 0
        AND "massageNet" IS NOT NULL AND "massageNet" >= 0
        AND "inputGross" IS NULL AND "tareWeight" IS NULL
        AND "injectorGross" IS NULL AND "massageGross" IS NULL
      )
    )
);

CREATE TABLE "WorkshopMovementAudit" (
    "id" TEXT NOT NULL,
    "dayId" TEXT NOT NULL,
    "authorId" TEXT NOT NULL,
    "action" "WorkshopMovementAuditAction" NOT NULL,
    "reason" TEXT,
    "before" JSONB,
    "after" JSONB,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "WorkshopMovementAudit_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "WorkshopProduct_name_key" ON "WorkshopProduct"("name");
CREATE INDEX "WorkshopProduct_isActive_sortOrder_name_idx" ON "WorkshopProduct"("isActive", "sortOrder", "name");
CREATE UNIQUE INDEX "WorkshopMovementDay_date_key" ON "WorkshopMovementDay"("date");
CREATE INDEX "WorkshopMovementDay_status_date_idx" ON "WorkshopMovementDay"("status", "date");
CREATE INDEX "WorkshopMovementDay_createdById_createdAt_idx" ON "WorkshopMovementDay"("createdById", "createdAt");
CREATE UNIQUE INDEX "WorkshopMovementRow_dayId_rowNumber_key" ON "WorkshopMovementRow"("dayId", "rowNumber");
CREATE INDEX "WorkshopMovementRow_dayId_productId_rowNumber_idx" ON "WorkshopMovementRow"("dayId", "productId", "rowNumber");
CREATE INDEX "WorkshopMovementRow_productId_idx" ON "WorkshopMovementRow"("productId");
CREATE INDEX "WorkshopMovementAudit_dayId_createdAt_idx" ON "WorkshopMovementAudit"("dayId", "createdAt");
CREATE INDEX "WorkshopMovementAudit_authorId_createdAt_idx" ON "WorkshopMovementAudit"("authorId", "createdAt");

ALTER TABLE "WorkshopMovementDay" ADD CONSTRAINT "WorkshopMovementDay_createdById_fkey"
  FOREIGN KEY ("createdById") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "WorkshopMovementDay" ADD CONSTRAINT "WorkshopMovementDay_confirmedById_fkey"
  FOREIGN KEY ("confirmedById") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "WorkshopMovementRow" ADD CONSTRAINT "WorkshopMovementRow_dayId_fkey"
  FOREIGN KEY ("dayId") REFERENCES "WorkshopMovementDay"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "WorkshopMovementRow" ADD CONSTRAINT "WorkshopMovementRow_productId_fkey"
  FOREIGN KEY ("productId") REFERENCES "WorkshopProduct"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "WorkshopMovementAudit" ADD CONSTRAINT "WorkshopMovementAudit_dayId_fkey"
  FOREIGN KEY ("dayId") REFERENCES "WorkshopMovementDay"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "WorkshopMovementAudit" ADD CONSTRAINT "WorkshopMovementAudit_authorId_fkey"
  FOREIGN KEY ("authorId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

INSERT INTO "WorkshopProduct" ("id", "name", "calculationType", "isActive", "sortOrder", "createdAt", "updatedAt")
VALUES
  ('workshop-product-korbanat-filey', 'Корбанат (Филей)', 'STANDARD', true, 0, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP),
  ('workshop-product-okorok', 'Окорок', 'STANDARD', true, 1, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP),
  ('workshop-product-yazyk', 'Язык', 'TONGUE', true, 2, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP);
