ALTER TABLE "BriseInventoryDevice"
  ADD COLUMN "observedViaIp" TEXT NOT NULL DEFAULT '',
  ADD COLUMN "networkCidr" TEXT NOT NULL DEFAULT '';
