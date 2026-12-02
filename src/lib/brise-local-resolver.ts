import "server-only";

import { isIP } from "node:net";
import { briseRequest } from "@/lib/brise-api";
import { getBriseInventoryDb } from "@/lib/brise-inventory-db";
import {
  cacheCloudIdentity,
  getBriseCloudDeviceIds,
  getCachedCloudIdentity,
  localPrototypeEnabled,
} from "@/lib/brise-cloud-catalog";
import type { LocalDeviceIdentity } from "@/lib/brise-local-api";

/**
 * Resolve automaticamente o endereço privado observado via UDP, restrito
 * à sub-rede configurada para testes e a séries conhecidas no Cloud.
 * Nenhum IP é aceito do cliente HTTP; só o inventário PostgreSQL.
 */
function numericIp(ip: string): number | null {
  if (isIP(ip) !== 4) return null;
  const parts = ip.split(".").map(Number);
  return (((parts[0] << 24) >>> 0) +
    (parts[1] << 16) + (parts[2] << 8) + parts[3]) >>> 0;
}

function inAllowedNetwork(ip: string): boolean {
  const ipNumber = numericIp(ip);
  const cidrList = process.env.BRISE_LOCAL_ALLOWED_CIDRS;
  if (ipNumber === null || !cidrList) return false;

  return cidrList.split(",").some((value) => {
    const [address, prefixText] = value.trim().split("/");
    const network = numericIp(address);
    const prefix = Number(prefixText);
    // Redes de desenvolvimento controladas; não aceitar 0.0.0.0/0.
    if (network === null || !Number.isInteger(prefix) ||
      prefix < 16 || prefix > 32) return false;
    const mask = prefix === 0 ? 0 : (0xFFFFFFFF << (32 - prefix)) >>> 0;
    return (ipNumber & mask) === (network & mask);
  });
}

function norm(value: string): string {
  return value.normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/\s+/g, " ").trim().toUpperCase();
}
function mac(value: string): string | null {
  const normalized = value.replace(/[-:.]/g, "").toUpperCase();
  return /^[0-9A-F]{12}$/.test(normalized) ? normalized : null;
}

let cachedCloudIds: { until: number; ids: Set<number> } | null = null;
async function isInCloudCatalog(serial: number): Promise<boolean> {
  if (cachedCloudIds && cachedCloudIds.until > Date.now()) {
    return cachedCloudIds.ids.has(serial);
  }
  try {
    const ids = await getBriseCloudDeviceIds();
    cachedCloudIds = { until: Date.now() + 60_000, ids: new Set(ids) };
    return cachedCloudIds.ids.has(serial);
  } catch {
    // Catálogo local persistido por uma consulta Cloud anterior.
    return (await getCachedCloudIdentity(serial)) !== null;
  }
}

export async function resolveDynamicLocalDevice(
  serial: number,
): Promise<LocalDeviceIdentity | null> {
  if (!localPrototypeEnabled() || !Number.isSafeInteger(serial) || serial <= 0) {
    return null;
  }

  const db = getBriseInventoryDb();
  const row = await db.briseInventoryDevice.findUnique({
    where: { serialNumber: serial },
  });
  if (!row || row.status === "BLOCKED" || row.status === "CONFLICT" ||
    row.conflictAt !== null || !inAllowedNetwork(row.ipAddress) ||
    row.lastSeenAt.getTime() < Date.now() - 10 * 60_000) {
    return null;
  }

  if (!await isInCloudCatalog(serial)) return null;

  let cloud = await getCachedCloudIdentity(serial);
  if (!cloud?.name) {
    try {
      const config = await briseRequest<Record<string, unknown>>(
        "/device/" + serial + "/configs",
        { signal: AbortSignal.timeout(2500) },
      );
      await cacheCloudIdentity(serial, config);
      cloud = await getCachedCloudIdentity(serial);
    } catch {
      return null;
    }
  }
  if (!cloud?.name || norm(row.name) !== norm(cloud.name)) return null;

  // Se o fabricante informar MAC na API Cloud, divergência bloqueia o acesso.
  if (cloud.macAddress && mac(cloud.macAddress) !== mac(row.macAddress)) {
    return null;
  }
  if (cloud.model && norm(row.model) !== norm(cloud.model)) return null;

  return {
    deviceId: serial,
    ip: row.ipAddress,
    mac: row.macAddress,
  };
}
