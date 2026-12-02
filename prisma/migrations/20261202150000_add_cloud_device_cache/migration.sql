CREATE TABLE "BriseCloudDevice" (
    "serialNumber" INTEGER NOT NULL,
    "name" TEXT,
    "model" TEXT,
    "macAddress" TEXT,
    "lastSeenAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "BriseCloudDevice_pkey" PRIMARY KEY ("serialNumber")
);

CREATE INDEX "BriseCloudDevice_lastSeenAt_idx" ON "BriseCloudDevice"("lastSeenAt");
