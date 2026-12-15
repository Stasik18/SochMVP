BEGIN;

-- Historical migrations allowed only one workshop card per date, regardless
-- of status. Preserve cancelled cards, but allow a new active card for that date.
DROP INDEX "WorkshopMovementDay_date_key";

CREATE INDEX "WorkshopMovementDay_date_idx"
  ON "WorkshopMovementDay"("date");

CREATE UNIQUE INDEX "WorkshopMovementDay_active_date_key"
  ON "WorkshopMovementDay"("date")
  WHERE "status" <> 'CANCELLED';

COMMIT;
