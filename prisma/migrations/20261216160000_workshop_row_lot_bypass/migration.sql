ALTER TYPE "WorkshopMovementAuditAction" ADD VALUE 'LOT_ALLOCATION_SKIPPED';

ALTER TABLE "WorkshopMovementRow"
ADD COLUMN "lotAllocationSkipped" BOOLEAN NOT NULL DEFAULT false;
