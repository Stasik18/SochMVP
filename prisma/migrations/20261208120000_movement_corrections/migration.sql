-- Classify existing movements before changing the default for new rows.
CREATE TYPE "MovementSource" AS ENUM ('LEGACY', 'MANUAL', 'INITIAL_IMPORT', 'CORRECTION');
CREATE TYPE "CorrectionAction" AS ENUM ('CANCEL', 'CORRECT');

ALTER TABLE "Movement"
ADD COLUMN "source" "MovementSource" NOT NULL DEFAULT 'LEGACY';

-- The confirmed initial inventory is uniquely identified by all three values.
UPDATE "Movement"
SET "source" = 'INITIAL_IMPORT'
WHERE "type" = 'INCOME'
  AND "comment" = 'Начальная инвентаризация'
  AND "createdAt" = TIMESTAMP '2026-12-02 00:00:00';

-- Keep existing non-import movements explicitly marked as legacy. The column
-- default is then switched so future ordinary Prisma inserts are MANUAL.
ALTER TABLE "Movement" ALTER COLUMN "source" SET DEFAULT 'MANUAL';

CREATE TABLE "MovementCorrection" (
    "id" TEXT NOT NULL,
    "originalMovementId" TEXT NOT NULL,
    "reversalMovementId" TEXT NOT NULL,
    "replacementMovementId" TEXT,
    "action" "CorrectionAction" NOT NULL,
    "reason" TEXT NOT NULL,
    "authorId" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "MovementCorrection_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "MovementCorrection_action_replacement_check" CHECK (
        ("action" = 'CANCEL' AND "replacementMovementId" IS NULL)
        OR ("action" = 'CORRECT' AND "replacementMovementId" IS NOT NULL)
    ),
    CONSTRAINT "MovementCorrection_distinct_movements_check" CHECK (
        "originalMovementId" <> "reversalMovementId"
        AND ("replacementMovementId" IS NULL OR "originalMovementId" <> "replacementMovementId")
        AND ("replacementMovementId" IS NULL OR "reversalMovementId" <> "replacementMovementId")
    )
);

CREATE UNIQUE INDEX "MovementCorrection_originalMovementId_key"
ON "MovementCorrection"("originalMovementId");
CREATE UNIQUE INDEX "MovementCorrection_reversalMovementId_key"
ON "MovementCorrection"("reversalMovementId");
CREATE UNIQUE INDEX "MovementCorrection_replacementMovementId_key"
ON "MovementCorrection"("replacementMovementId");
CREATE INDEX "MovementCorrection_createdAt_idx"
ON "MovementCorrection"("createdAt");
CREATE INDEX "MovementCorrection_authorId_createdAt_idx"
ON "MovementCorrection"("authorId", "createdAt");

ALTER TABLE "MovementCorrection"
ADD CONSTRAINT "MovementCorrection_originalMovementId_fkey"
FOREIGN KEY ("originalMovementId") REFERENCES "Movement"("id")
ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "MovementCorrection"
ADD CONSTRAINT "MovementCorrection_reversalMovementId_fkey"
FOREIGN KEY ("reversalMovementId") REFERENCES "Movement"("id")
ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "MovementCorrection"
ADD CONSTRAINT "MovementCorrection_replacementMovementId_fkey"
FOREIGN KEY ("replacementMovementId") REFERENCES "Movement"("id")
ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "MovementCorrection"
ADD CONSTRAINT "MovementCorrection_authorId_fkey"
FOREIGN KEY ("authorId") REFERENCES "User"("id")
ON DELETE RESTRICT ON UPDATE CASCADE;
