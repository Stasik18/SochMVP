-- Preserve all recorded weights while removing the redundant calculation-type metadata.
BEGIN;

-- Stop before any DDL if current catalog names cannot safely determine the old mode.
DO $$
BEGIN
  IF EXISTS (
    SELECT 1
    FROM "WorkshopProduct"
    WHERE ("calculationType" = 'TONGUE') <> ("name" = 'Язык')
  ) THEN
    RAISE EXCEPTION 'Workshop calculation type conflicts with product name; review catalog rows before removing the type field';
  END IF;
END $$;

-- Remove only the obsolete metadata from historical JSON snapshots; keep all event data.
UPDATE "WorkshopMovementAudit" AS audit
SET "before" = jsonb_set(
  audit."before",
  '{rows}',
  COALESCE(
    (SELECT jsonb_agg(row_snapshot.value - 'calculationType')
     FROM jsonb_array_elements(audit."before" -> 'rows') AS row_snapshot(value)),
    '[]'::jsonb
  ),
  false
)
WHERE jsonb_typeof(audit."before" -> 'rows') = 'array';

UPDATE "WorkshopMovementAudit" AS audit
SET "after" = jsonb_set(
  audit."after",
  '{rows}',
  COALESCE(
    (SELECT jsonb_agg(row_snapshot.value - 'calculationType')
     FROM jsonb_array_elements(audit."after" -> 'rows') AS row_snapshot(value)),
    '[]'::jsonb
  ),
  false
)
WHERE jsonb_typeof(audit."after" -> 'rows') = 'array';

ALTER TABLE "WorkshopMovementRow"
DROP CONSTRAINT "WorkshopMovementRow_weight_values_check";

-- Older STANDARD rows stored inputGross and tareWeight but left inputNet NULL.
-- Materialize the already-defined net input before making it mandatory.
UPDATE "WorkshopMovementRow"
SET "inputNet" = "inputGross" - "tareWeight"
WHERE "inputNet" IS NULL;

ALTER TABLE "WorkshopMovementRow"
ALTER COLUMN "inputNet" SET NOT NULL;

ALTER TABLE "WorkshopMovementRow"
DROP CONSTRAINT "WorkshopMovementRow_productId_calculationType_fkey";

DROP INDEX "WorkshopProduct_id_calculationType_key";

ALTER TABLE "WorkshopMovementRow"
DROP COLUMN "calculationType";

ALTER TABLE "WorkshopProduct"
DROP COLUMN "calculationType";

DROP TYPE "WorkshopCalculationType";

-- inputNet is required; all other measurements are independently optional.
-- A provided gross input and tare must agree with the recorded net input.
ALTER TABLE "WorkshopMovementRow"
ADD CONSTRAINT "WorkshopMovementRow_weight_values_check" CHECK (
  "inputNet" > 0
  AND ("inputGross" IS NULL OR "inputGross" >= 0)
  AND ("tareWeight" IS NULL OR "tareWeight" >= 0)
  AND ("injectorGross" IS NULL OR "injectorGross" >= 0)
  AND ("massageGross" IS NULL OR "massageGross" >= 0)
  AND ("massageNet" IS NULL OR "massageNet" >= 0)
  AND (
    "inputGross" IS NULL
    OR "tareWeight" IS NULL
    OR "inputNet" = "inputGross" - "tareWeight"
  )
);

ALTER TABLE "WorkshopMovementRow"
ADD CONSTRAINT "WorkshopMovementRow_productId_fkey"
FOREIGN KEY ("productId") REFERENCES "WorkshopProduct"("id")
ON DELETE RESTRICT ON UPDATE CASCADE;

COMMIT;
