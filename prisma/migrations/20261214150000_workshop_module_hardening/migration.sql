-- Backfill stable keys for rows created before idempotency was introduced.
ALTER TABLE "WorkshopMovementRow"
ADD COLUMN "clientRequestId" TEXT;

UPDATE "WorkshopMovementRow"
SET "clientRequestId" = 'existing-' || "id"
WHERE "clientRequestId" IS NULL;

ALTER TABLE "WorkshopMovementRow"
ALTER COLUMN "clientRequestId" SET NOT NULL;

CREATE UNIQUE INDEX "WorkshopMovementRow_dayId_clientRequestId_key"
ON "WorkshopMovementRow"("dayId", "clientRequestId");

-- Keep creation keys reserved in audit after a row is later deleted.
ALTER TABLE "WorkshopMovementAudit"
ADD COLUMN "clientRequestId" TEXT;

CREATE UNIQUE INDEX "WorkshopMovementAudit_dayId_clientRequestId_key"
ON "WorkshopMovementAudit"("dayId", "clientRequestId");

-- Make the duplicated row calculation type agree with the referenced product.
CREATE UNIQUE INDEX "WorkshopProduct_id_calculationType_key"
ON "WorkshopProduct"("id", "calculationType");

ALTER TABLE "WorkshopMovementRow"
DROP CONSTRAINT "WorkshopMovementRow_productId_fkey";

ALTER TABLE "WorkshopMovementRow"
ADD CONSTRAINT "WorkshopMovementRow_productId_calculationType_fkey"
FOREIGN KEY ("productId", "calculationType")
REFERENCES "WorkshopProduct"("id", "calculationType")
ON DELETE RESTRICT ON UPDATE CASCADE;
