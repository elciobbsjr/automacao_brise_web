-- Registro de observações UDP (sem autorização automática de controle).
CREATE TYPE "BriseInventoryStatus" AS ENUM ('PENDING', 'APPROVED', 'CONFLICT', 'BLOCKED');

CREATE TABLE "BriseInventoryDevice" (
  "serialNumber" INTEGER NOT NULL,
  "macAddress" VARCHAR(17) NOT NULL,
  "ipAddress" VARCHAR(45) NOT NULL,
  "name" TEXT NOT NULL DEFAULT '',
  "model" TEXT NOT NULL DEFAULT '',
  "firmware" TEXT NOT NULL DEFAULT '',
  "ssid" TEXT NOT NULL DEFAULT '',
  "rssi" INTEGER,
  "status" "BriseInventoryStatus" NOT NULL DEFAULT 'PENDING',
  "firstSeenAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "lastSeenAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "conflictAt" TIMESTAMP(3),
  CONSTRAINT "BriseInventoryDevice_pkey" PRIMARY KEY ("serialNumber")
);

CREATE UNIQUE INDEX "BriseInventoryDevice_macAddress_key" ON "BriseInventoryDevice"("macAddress");
CREATE INDEX "BriseInventoryDevice_status_idx" ON "BriseInventoryDevice"("status");
CREATE INDEX "BriseInventoryDevice_lastSeenAt_idx" ON "BriseInventoryDevice"("lastSeenAt");
