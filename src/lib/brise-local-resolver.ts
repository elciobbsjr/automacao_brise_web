import "server-only";

import { getBriseInventoryDb } from "@/lib/brise-inventory-db";
import {
  getCachedCloudIdentity,
  localPrototypeEnabled,
} from "@/lib/brise-cloud-catalog";
import { isDiscoveredOnCurrentNetwork } from "@/lib/brise-network";
import type { LocalDeviceIdentity } from "@/lib/brise-local-api";

function normalizeName(value: string): string {
  return value.normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/\s+/g, " ").trim().toUpperCase();
}

function normalizeMac(value: string): string | null {
  const cleaned = value.replace(/[-:.]/g, "").toUpperCase();
  return /^[0-9A-F]{12}$/.test(cleaned) ? cleaned : null;
}

const DISCOVERY_TTL_MS = 6 * 60_000;

/** Lista SOMENTE Brises encontrados recentemente em uma interface LAN ativa. */
export async function getActiveLocalBriseIds(): Promise<number[]> {
  if (!localPrototypeEnabled()) return [];
  const db = getBriseInventoryDb();
  const list = await db.briseInventoryDevice.findMany({
    where: {
      lastSeenAt: { gte: new Date(Date.now() - DISCOVERY_TTL_MS) },
      status: { notIn: ["CONFLICT", "BLOCKED"] },
      conflictAt: null,
    },
    select: {
      serialNumber: true,
      ipAddress: true,
      observedViaIp: true,
    },
  });
  return list
    .filter((row) =>
      row.observedViaIp !== "" &&
      isDiscoveredOnCurrentNetwork(row.ipAddress, row.observedViaIp))
    .map((row) => row.serialNumber)
    .sort((a, b) => a - b);
}

/**
 * Obtém IP do PostgreSQL sem JSON, CIDR ou SSID estático.
 * A rede tem que estar ativa no notebook e a descoberta ser recente.
 *
 * No modo portátil, o Brise pode ser controlado mesmo sem nunca ter
 * constado do Cloud, pois o objetivo é funcionar com o aparelho de casa.
 * Se houver cadastro Cloud salvo, diferenças de identidade bloqueiam.
 */
export async function resolveDynamicLocalDevice(
  serial: number,
): Promise<LocalDeviceIdentity | null> {
  if (!localPrototypeEnabled() ||
      !Number.isSafeInteger(serial) || serial <= 0) return null;

  const db = getBriseInventoryDb();
  const row = await db.briseInventoryDevice.findUnique({
    where: { serialNumber: serial },
  });

  if (!row ||
      row.status === "BLOCKED" || row.status === "CONFLICT" ||
      row.conflictAt !== null ||
      row.lastSeenAt.getTime() < Date.now() - DISCOVERY_TTL_MS ||
      !row.observedViaIp ||
      !isDiscoveredOnCurrentNetwork(row.ipAddress, row.observedViaIp)) {
    return null;
  }

  const cloud = await getCachedCloudIdentity(serial);
  if (cloud) {
    if (cloud.name && normalizeName(row.name) !== normalizeName(cloud.name))
      return null;
    if (cloud.model && normalizeName(row.model) !== normalizeName(cloud.model))
      return null;
    if (cloud.macAddress && normalizeMac(row.macAddress) !== normalizeMac(cloud.macAddress))
      return null;
  }

  // Vínculo ao IP real da interface impede usar um registro antigo após
  // uma troca de rede, mesmo quando as sub-redes têm endereços parecidos.
  return {
    deviceId: serial,
    ip: row.ipAddress,
    mac: row.macAddress,
    observedViaIp: row.observedViaIp,
  };
}
