import "server-only";

import { briseRequest, BriseApiError } from "@/lib/brise-api";
import { getBriseInventoryDb } from "@/lib/brise-inventory-db";

interface BriseCloudList {
  devices: Array<{ deviceId: number }>;
}
export interface CloudCatalogIdentity {
  deviceId: number;
  name: string | null;
  model: string | null;
  macAddress: string | null;
}
const LIST_CACHE_MS = 60_000;
let listCache: { at: number; ids: number[] } | null = null;
let pending: Promise<number[]> | null = null;

export function localPrototypeEnabled(): boolean {
  return process.env.NODE_ENV === "development" &&
    process.env.BRISE_LOCAL_PROTOTYPE_ENABLED === "true";
}
function validSerial(serial: number): boolean {
  return Number.isSafeInteger(serial) && serial > 0;
}

async function fetchCloudList(): Promise<number[]> {
  const data = await briseRequest<BriseCloudList>(
    "/user/devices", { signal: AbortSignal.timeout(5000) },
  );
  if (!data || !Array.isArray(data.devices) ||
    data.devices.some((item) => !validSerial(item.deviceId))) {
    throw new BriseApiError("Lista Cloud inválida.", 502);
  }
  const ids = [...new Set(data.devices.map((device) => device.deviceId))];
  if (localPrototypeEnabled()) {
    // O Cloud deve continuar funcionando mesmo que o DB de inventário caia.
    try {
      const db = getBriseInventoryDb();
      await db.$transaction(async (tx) => {
        await tx.briseCloudDevice.deleteMany({
          where: { serialNumber: { notIn: ids } },
        });
        await tx.briseCloudDevice.createMany({
          data: ids.map((serialNumber) => ({ serialNumber })),
          skipDuplicates: true,
        });
        await tx.briseCloudDevice.updateMany({
          where: { serialNumber: { in: ids } },
          data: { lastSeenAt: new Date() },
        });
      });
    } catch (error) {
      console.warn("[brise-cloud-catalog] Cache indisponível; mantendo Cloud:", error);
    }
  }
  listCache = { at: Date.now(), ids };
  return ids;
}

export async function getBriseCloudDeviceIds(): Promise<number[]> {
  if (process.env.BRISE_LOCAL_RUNTIME_ENABLED !== "true" &&
      listCache && Date.now() - listCache.at < LIST_CACHE_MS) {
    return listCache.ids;
  }
  pending ??= fetchCloudList().finally(() => { pending = null; });
  return pending;
}

export async function getCachedBriseCloudDeviceIds(): Promise<number[]> {
  if (!localPrototypeEnabled()) return [];
  const db = getBriseInventoryDb();
  const entries = await db.briseCloudDevice.findMany({
    select: { serialNumber: true }, orderBy: { serialNumber: "asc" },
  });
  return entries.map((entry) => entry.serialNumber);
}

export async function getCachedCloudIdentity(
  serial: number,
): Promise<CloudCatalogIdentity | null> {
  if (!localPrototypeEnabled()) return null;
  const db = getBriseInventoryDb();
  const found = await db.briseCloudDevice.findUnique({
    where: { serialNumber: serial },
  });
  return found ? {
    deviceId: found.serialNumber,
    name: found.name,
    model: found.model,
    macAddress: found.macAddress,
  } : null;
}

export async function cacheCloudIdentity(
  serial: number,
  config: Record<string, unknown>,
): Promise<void> {
  if (!localPrototypeEnabled() || !validSerial(serial)) return;
  const name = typeof config.name === "string" && config.name.trim()
    ? config.name.trim() : null;
  const modelValue = config.MODEL ?? config.model;
  const model = typeof modelValue === "string" && modelValue.trim()
    ? modelValue.trim() : null;
  const macValue = config.macAddress ?? config.mac ?? config.MAC;
  const macAddress = typeof macValue === "string" && macValue.trim()
    ? macValue.trim().toUpperCase() : null;
  if (!name && !model && !macAddress) return;

  // Somente grava configuração de um aparelho que já consta do catálogo Cloud.
  const db = getBriseInventoryDb();
  await db.briseCloudDevice.updateMany({
    where: { serialNumber: serial },
    data: {
      ...(name ? { name } : {}),
      ...(model ? { model } : {}),
      ...(macAddress ? { macAddress } : {}),
    },
  });
}
