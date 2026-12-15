BEGIN;

ALTER TABLE "WorkshopMovementRow"
  ADD COLUMN "producedProductId" TEXT;

CREATE INDEX "WorkshopMovementRow_producedProductId_idx"
  ON "WorkshopMovementRow"("producedProductId");

ALTER TABLE "WorkshopMovementRow"
  ADD CONSTRAINT "WorkshopMovementRow_producedProductId_fkey"
  FOREIGN KEY ("producedProductId") REFERENCES "Product"("id")
  ON DELETE RESTRICT ON UPDATE CASCADE;

COMMIT;
