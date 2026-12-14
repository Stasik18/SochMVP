BEGIN;

ALTER TABLE "WorkshopMovementRow"
ADD COLUMN "injectorNet" DECIMAL(12,3);

-- injectorNet is introduced after the calculation-type removal migration,
-- so extend the replacement constraint here to validate it when present.
ALTER TABLE "WorkshopMovementRow"
DROP CONSTRAINT "WorkshopMovementRow_weight_values_check";

ALTER TABLE "WorkshopMovementRow"
ADD CONSTRAINT "WorkshopMovementRow_weight_values_check" CHECK (
  "inputNet" > 0
  AND ("inputGross" IS NULL OR "inputGross" >= 0)
  AND ("tareWeight" IS NULL OR "tareWeight" >= 0)
  AND ("injectorGross" IS NULL OR "injectorGross" >= 0)
  AND ("injectorNet" IS NULL OR "injectorNet" >= 0)
  AND ("massageGross" IS NULL OR "massageGross" >= 0)
  AND ("massageNet" IS NULL OR "massageNet" >= 0)
  AND (
    "inputGross" IS NULL
    OR "tareWeight" IS NULL
    OR "inputNet" = "inputGross" - "tareWeight"
  )
);

COMMIT;
