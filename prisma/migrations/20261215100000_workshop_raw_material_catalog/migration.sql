BEGIN;

-- The previous unification migration used PRODUCTS. Keep it immutable and
-- reclassify its links here; this also works when that migration is still pending.
ALTER TABLE "WorkshopMovementRow"
  DROP CONSTRAINT "WorkshopMovementRow_product_or_legacy_check";

-- Archive names are historical labels, not a catalog key. Multiple legacy
-- rows may therefore preserve the same name without blocking safe migration.
ALTER TABLE "WorkshopProductLegacy" DROP CONSTRAINT "WorkshopProductLegacy_name_key";
CREATE INDEX "WorkshopProductLegacy_name_idx" ON "WorkshopProductLegacy"("name");

-- If an old archived name now exists in the authoritative raw-material
-- catalog, link it exactly. Unmatched archive records remain intact.
UPDATE "WorkshopMovementRow" AS row
SET "productId" = raw."id", "legacyProductId" = NULL
FROM "WorkshopProductLegacy" AS legacy
JOIN "Product" AS raw
  ON raw."name" = legacy."name"
  AND raw."category" = 'RAW_MATERIAL'
WHERE row."legacyProductId" = legacy."id";

-- Repoint rows previously attached to any other Product category when an
-- exact RAW_MATERIAL name exists. Product uniqueness within a category makes
-- this mapping unambiguous.
UPDATE "WorkshopMovementRow" AS row
SET "productId" = raw."id"
FROM "Product" AS old_product
JOIN "Product" AS raw
  ON raw."name" = old_product."name"
  AND raw."category" = 'RAW_MATERIAL'
WHERE row."productId" = old_product."id"
  AND old_product."category" <> 'RAW_MATERIAL';

-- Preserve every remaining non-raw link as a read-only historical label.
-- A per-row archive key avoids merging rows or inventing an association.
INSERT INTO "WorkshopProductLegacy" (
  "id", "name", "isActive", "sortOrder", "createdAt", "updatedAt"
)
SELECT
  'unified-raw-archive-' || row."id",
  old_product."name",
  old_product."isActive",
  0,
  old_product."createdAt",
  old_product."createdAt"
FROM "WorkshopMovementRow" AS row
JOIN "Product" AS old_product ON old_product."id" = row."productId"
WHERE old_product."category" <> 'RAW_MATERIAL';

UPDATE "WorkshopMovementRow" AS row
SET "productId" = NULL,
    "legacyProductId" = 'unified-raw-archive-' || row."id"
FROM "Product" AS old_product
WHERE old_product."id" = row."productId"
  AND old_product."category" <> 'RAW_MATERIAL';

ALTER TABLE "WorkshopMovementRow"
  ADD CONSTRAINT "WorkshopMovementRow_product_or_legacy_check" CHECK (
    ("productId" IS NOT NULL AND "legacyProductId" IS NULL)
    OR ("productId" IS NULL AND "legacyProductId" IS NOT NULL)
  );

COMMIT;
