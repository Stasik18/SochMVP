BEGIN;

ALTER TYPE "MovementSource" ADD VALUE 'WORKSHOP';
ALTER TYPE "WorkshopMovementAuditAction" ADD VALUE 'LOT_ALLOCATION_ASSIGNED';

ALTER TABLE "WorkshopMovementRow"
  ADD CONSTRAINT "WorkshopMovementRow_id_productId_key" UNIQUE ("id", "productId");

CREATE TABLE "WorkshopMovementRowLotAllocation" (
  "id" TEXT NOT NULL,
  "rowId" TEXT NOT NULL,
  "productId" TEXT NOT NULL,
  "inventoryLotId" TEXT,
  "unallocatedStockId" TEXT,
  "movementId" TEXT,
  "quantity" DECIMAL(12,3) NOT NULL,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "WorkshopMovementRowLotAllocation_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "WorkshopMovementRowLotAllocation_quantity_source_check" CHECK (
    "quantity" > 0
    AND (("inventoryLotId" IS NOT NULL AND "unallocatedStockId" IS NULL)
      OR ("inventoryLotId" IS NULL AND "unallocatedStockId" IS NOT NULL))
  )
);

CREATE UNIQUE INDEX "WorkshopMovementRowLotAllocation_movementId_key"
  ON "WorkshopMovementRowLotAllocation"("movementId");
CREATE UNIQUE INDEX "WorkshopMovementRowLotAllocation_movementId_productId_key"
  ON "WorkshopMovementRowLotAllocation"("movementId", "productId");
CREATE UNIQUE INDEX "WorkshopMovementRowLotAllocation_rowId_inventoryLotId_key"
  ON "WorkshopMovementRowLotAllocation"("rowId", "inventoryLotId");
CREATE UNIQUE INDEX "WorkshopMovementRowLotAllocation_rowId_unallocatedStockId_key"
  ON "WorkshopMovementRowLotAllocation"("rowId", "unallocatedStockId");
CREATE INDEX "WorkshopMovementRowLotAllocation_productId_inventoryLotId_movementId_idx"
  ON "WorkshopMovementRowLotAllocation"("productId", "inventoryLotId", "movementId");
CREATE INDEX "WorkshopMovementRowLotAllocation_productId_unallocatedStockId_movementId_idx"
  ON "WorkshopMovementRowLotAllocation"("productId", "unallocatedStockId", "movementId");

ALTER TABLE "WorkshopMovementRowLotAllocation"
  ADD CONSTRAINT "WorkshopMovementRowLotAllocation_rowId_productId_fkey"
    FOREIGN KEY ("rowId", "productId") REFERENCES "WorkshopMovementRow"("id", "productId") ON DELETE CASCADE ON UPDATE CASCADE,
  ADD CONSTRAINT "WorkshopMovementRowLotAllocation_productId_fkey"
    FOREIGN KEY ("productId") REFERENCES "Product"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  ADD CONSTRAINT "WorkshopMovementRowLotAllocation_inventoryLotId_productId_fkey"
    FOREIGN KEY ("inventoryLotId", "productId") REFERENCES "InventoryLot"("id", "productId") ON DELETE RESTRICT ON UPDATE CASCADE,
  ADD CONSTRAINT "WorkshopMovementRowLotAllocation_unallocatedStockId_productId_fkey"
    FOREIGN KEY ("unallocatedStockId", "productId") REFERENCES "UnallocatedStock"("id", "productId") ON DELETE RESTRICT ON UPDATE CASCADE,
  ADD CONSTRAINT "WorkshopMovementRowLotAllocation_movementId_productId_fkey"
    FOREIGN KEY ("movementId", "productId") REFERENCES "Movement"("id", "productId") ON DELETE RESTRICT ON UPDATE CASCADE;

COMMIT;
