BEGIN;

-- Keep unmatched workshop catalog records only as a read-only history archive.
-- A workshop record is matched only to an exact Product name in PRODUCTS.
CREATE TABLE "WorkshopProductLegacy" (
  "id" TEXT NOT NULL,
  "name" TEXT NOT NULL,
  "isActive" BOOLEAN NOT NULL DEFAULT true,
  "sortOrder" INTEGER NOT NULL DEFAULT 0,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "WorkshopProductLegacy_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "WorkshopProductLegacy_name_key" UNIQUE ("name")
);

INSERT INTO "WorkshopProductLegacy" ("id", "name", "isActive", "sortOrder", "createdAt", "updatedAt")
SELECT old_product."id", old_product."name", old_product."isActive", old_product."sortOrder",
       old_product."createdAt", old_product."updatedAt"
FROM "WorkshopProduct" AS old_product
LEFT JOIN "Product" AS product
  ON product."name" = old_product."name"
  AND product."category" = 'PRODUCTS'
GROUP BY old_product."id", old_product."name", old_product."isActive", old_product."sortOrder",
         old_product."createdAt", old_product."updatedAt"
HAVING COUNT(product."id") <> 1;

CREATE INDEX "WorkshopProductLegacy_isActive_sortOrder_name_idx"
  ON "WorkshopProductLegacy"("isActive", "sortOrder", "name");

ALTER TABLE "WorkshopMovementRow"
  DROP CONSTRAINT "WorkshopMovementRow_productId_fkey";

DROP INDEX "WorkshopMovementRow_dayId_productId_rowNumber_idx";
DROP INDEX "WorkshopMovementRow_productId_idx";

ALTER TABLE "WorkshopMovementRow"
  RENAME COLUMN "productId" TO "legacyWorkshopProductId";
ALTER TABLE "WorkshopMovementRow"
  ADD COLUMN "productId" TEXT,
  ADD COLUMN "legacyProductId" TEXT;

-- Map exact, unambiguous product names to the principal PRODUCT catalog.
UPDATE "WorkshopMovementRow" AS row
SET "productId" = product."id"
FROM "WorkshopProduct" AS old_product
JOIN "Product" AS product
  ON product."name" = old_product."name"
  AND product."category" = 'PRODUCTS'
WHERE row."legacyWorkshopProductId" = old_product."id";

-- Preserve every unmatched row through its archived catalog record. Never
-- select an arbitrary Product for an unmatched or ambiguous legacy name.
UPDATE "WorkshopMovementRow" AS row
SET "legacyProductId" = row."legacyWorkshopProductId"
WHERE row."productId" IS NULL;

ALTER TABLE "WorkshopMovementRow"
  ADD CONSTRAINT "WorkshopMovementRow_product_or_legacy_check" CHECK (
    ("productId" IS NOT NULL AND "legacyProductId" IS NULL)
    OR ("productId" IS NULL AND "legacyProductId" IS NOT NULL)
  );

ALTER TABLE "WorkshopMovementRow"
  ADD CONSTRAINT "WorkshopMovementRow_productId_fkey"
    FOREIGN KEY ("productId") REFERENCES "Product"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  ADD CONSTRAINT "WorkshopMovementRow_legacyProductId_fkey"
    FOREIGN KEY ("legacyProductId") REFERENCES "WorkshopProductLegacy"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

CREATE INDEX "WorkshopMovementRow_dayId_productId_rowNumber_idx"
  ON "WorkshopMovementRow"("dayId", "productId", "rowNumber");
CREATE INDEX "WorkshopMovementRow_productId_idx"
  ON "WorkshopMovementRow"("productId");
CREATE INDEX "WorkshopMovementRow_legacyProductId_idx"
  ON "WorkshopMovementRow"("legacyProductId");

ALTER TABLE "WorkshopMovementRow" DROP COLUMN "legacyWorkshopProductId";
DROP TABLE "WorkshopProduct";

COMMIT;
