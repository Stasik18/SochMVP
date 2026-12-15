BEGIN;

ALTER TABLE "Movement"
  ADD COLUMN "clientRequestId" TEXT,
  ADD COLUMN "inventoryLotId" TEXT,
  ADD COLUMN "unallocatedStockId" TEXT;

CREATE UNIQUE INDEX "Movement_clientRequestId_key"
  ON "Movement"("clientRequestId");
CREATE UNIQUE INDEX "Movement_id_productId_key"
  ON "Movement"("id", "productId");
CREATE INDEX "Movement_inventoryLotId_idx" ON "Movement"("inventoryLotId");
CREATE INDEX "Movement_unallocatedStockId_idx" ON "Movement"("unallocatedStockId");

CREATE TABLE "UnallocatedStock" (
  "id" TEXT NOT NULL,
  "productId" TEXT NOT NULL,
  "quantity" DECIMAL(20,3) NOT NULL,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "UnallocatedStock_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "UnallocatedStock_productId_key" UNIQUE ("productId"),
  CONSTRAINT "UnallocatedStock_id_productId_key" UNIQUE ("id", "productId")
);

-- Preserve each product's exact pre-migration net balance as explicitly
-- unallocated stock. This does not invent historic batch numbers or allocate
-- old expenses to receipts. Signed balances preserve legacy ADJUSTMENT history.
INSERT INTO "UnallocatedStock" ("id", "productId", "quantity", "updatedAt")
SELECT
  'legacy-' || movement_totals."productId",
  movement_totals."productId",
  movement_totals."quantity",
  CURRENT_TIMESTAMP
FROM (
  SELECT "productId",
    SUM(CASE
      WHEN "type" = 'INCOME' THEN "quantity"
      WHEN "type" = 'EXPENSE' THEN -"quantity"
      ELSE "quantity"
    END) AS "quantity"
  FROM "Movement"
  GROUP BY "productId"
) AS movement_totals
WHERE movement_totals."quantity" <> 0;

CREATE TABLE "InventoryLot" (
  "id" TEXT NOT NULL,
  "productId" TEXT NOT NULL,
  "number" TEXT NOT NULL,
  "receiptMovementId" TEXT NOT NULL,
  "initialQuantity" DECIMAL(12,3) NOT NULL,
  "remainingQuantity" DECIMAL(12,3) NOT NULL,
  "expiryDate" TIMESTAMP(3),
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "InventoryLot_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "InventoryLot_receiptMovementId_key" UNIQUE ("receiptMovementId"),
  CONSTRAINT "InventoryLot_receiptMovementId_productId_key" UNIQUE ("receiptMovementId", "productId"),
  CONSTRAINT "InventoryLot_id_productId_key" UNIQUE ("id", "productId"),
  CONSTRAINT "InventoryLot_productId_number_key" UNIQUE ("productId", "number"),
  CONSTRAINT "InventoryLot_number_not_blank_check" CHECK (length(btrim("number")) > 0),
  CONSTRAINT "InventoryLot_quantity_check" CHECK (
    "initialQuantity" > 0
    AND "remainingQuantity" >= 0
    AND "remainingQuantity" <= "initialQuantity"
  )
);

CREATE INDEX "InventoryLot_productId_remainingQuantity_idx"
  ON "InventoryLot"("productId", "remainingQuantity");

ALTER TABLE "InventoryLot"
  ADD CONSTRAINT "InventoryLot_productId_fkey"
  FOREIGN KEY ("productId") REFERENCES "Product"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  ADD CONSTRAINT "InventoryLot_receiptMovementId_productId_fkey"
  FOREIGN KEY ("receiptMovementId", "productId") REFERENCES "Movement"("id", "productId") ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "UnallocatedStock"
  ADD CONSTRAINT "UnallocatedStock_productId_fkey"
  FOREIGN KEY ("productId") REFERENCES "Product"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "Movement"
  ADD CONSTRAINT "Movement_inventoryLotId_productId_fkey"
  FOREIGN KEY ("inventoryLotId", "productId") REFERENCES "InventoryLot"("id", "productId") ON DELETE RESTRICT ON UPDATE CASCADE,
  ADD CONSTRAINT "Movement_unallocatedStockId_productId_fkey"
  FOREIGN KEY ("unallocatedStockId", "productId") REFERENCES "UnallocatedStock"("id", "productId") ON DELETE RESTRICT ON UPDATE CASCADE,
  ADD CONSTRAINT "Movement_single_stock_source_check"
  CHECK (NOT ("inventoryLotId" IS NOT NULL AND "unallocatedStockId" IS NOT NULL));

CREATE FUNCTION "validate_inventory_lot_receipt"() RETURNS trigger AS $$
DECLARE movement_type "MovementType";
DECLARE movement_product_id TEXT;
BEGIN
  SELECT "type", "productId" INTO movement_type, movement_product_id
  FROM "Movement" WHERE "id" = NEW."receiptMovementId";
  IF NOT FOUND OR movement_type <> 'INCOME' OR movement_product_id <> NEW."productId" THEN
    RAISE EXCEPTION 'InventoryLot must reference an INCOME movement for the same product';
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER "InventoryLot_validate_receipt_trigger"
BEFORE INSERT OR UPDATE ON "InventoryLot"
FOR EACH ROW EXECUTE FUNCTION "validate_inventory_lot_receipt"();

CREATE FUNCTION "validate_movement_stock_allocation"() RETURNS trigger AS $$
DECLARE current_type "MovementType";
DECLARE current_source "MovementSource";
DECLARE current_lot_id TEXT;
DECLARE current_unallocated_id TEXT;
DECLARE current_request_id TEXT;
DECLARE receipt_movement_id TEXT;
BEGIN
  IF TG_OP = 'UPDATE'
    AND NEW."type" IS NOT DISTINCT FROM OLD."type"
    AND NEW."source" IS NOT DISTINCT FROM OLD."source"
    AND NEW."inventoryLotId" IS NOT DISTINCT FROM OLD."inventoryLotId"
    AND NEW."unallocatedStockId" IS NOT DISTINCT FROM OLD."unallocatedStockId" THEN
    RETURN NULL;
  END IF;

  -- Read the final transaction state because a receipt is intentionally
  -- inserted before its lot and linked later in the same transaction.
  SELECT "type", "source", "inventoryLotId", "unallocatedStockId", "clientRequestId"
  INTO current_type, current_source, current_lot_id, current_unallocated_id, current_request_id
  FROM "Movement" WHERE "id" = NEW."id";
  IF NOT FOUND THEN RETURN NULL; END IF;

  IF current_source <> 'LEGACY' AND current_type IN ('INCOME', 'EXPENSE')
    AND current_lot_id IS NULL AND current_unallocated_id IS NULL THEN
    RAISE EXCEPTION 'New income and expense movements must reference a lot or unallocated stock';
  END IF;
  IF current_source = 'MANUAL' AND current_type IN ('INCOME', 'EXPENSE') AND current_request_id IS NULL THEN
    RAISE EXCEPTION 'A manual movement must include an idempotency request key';
  END IF;
  IF current_source = 'MANUAL' AND current_type = 'INCOME' AND current_lot_id IS NULL THEN
    RAISE EXCEPTION 'A manual income movement must create and reference its own inventory lot';
  END IF;
  IF current_source = 'INITIAL_IMPORT' AND current_type = 'INCOME' AND current_unallocated_id IS NULL THEN
    RAISE EXCEPTION 'An initial import without batch data must remain explicitly unallocated';
  END IF;

  IF current_type = 'INCOME' AND current_source <> 'CORRECTION' AND current_lot_id IS NOT NULL THEN
    SELECT "receiptMovementId" INTO receipt_movement_id
    FROM "InventoryLot" WHERE "id" = current_lot_id AND "productId" = NEW."productId";
    IF receipt_movement_id IS DISTINCT FROM NEW."id" THEN
      RAISE EXCEPTION 'An INCOME movement may only reference the lot it created';
    END IF;
  END IF;
  RETURN NULL;
END;
$$ LANGUAGE plpgsql;

CREATE CONSTRAINT TRIGGER "Movement_validate_stock_allocation_trigger"
AFTER INSERT OR UPDATE ON "Movement"
DEFERRABLE INITIALLY DEFERRED
FOR EACH ROW EXECUTE FUNCTION "validate_movement_stock_allocation"();

COMMIT;
