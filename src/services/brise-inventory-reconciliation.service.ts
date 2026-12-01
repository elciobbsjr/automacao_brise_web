import "server-only";

import { briseRequest } from "@/lib/brise-api";
import { getBriseInventoryDb } from "@/lib/brise-inventory-db";

/**
 * Concilia números de série observados pela LAN com a lista visível
 * ao token institucional. A lista Cloud NÃO é autoridade sobre MAC/IP
 * e nunca deve aprovar dispositivos automaticamente.
 */
export type CloudRegistration =
  | "matched"
  | "not_in_account"
  | "unavailable";

export async function getBriseReconciledInventory() {
  if (process.env.NODE_ENV !== "development") {
    throw new Error("Conciliação local só é suportada em desenvolvimento.");
  }

  const db = getBriseInventoryDb();
  const local = await db.briseInventoryDevice.findMany({
    orderBy: { serialNumber: "asc" },
  });

  let cloudIds: Set<number> | null = null;
  try {
    const response = await briseRequest<{ devices: Array<{ deviceId: number }> }>(
      "/user/devices",
      { signal: AbortSignal.timeout(6000) },
    );
    if (
      !response ||
      !Array.isArray(response.devices) ||
      response.devices.some(
        (device) =>
          !Number.isSafeInteger(device.deviceId) || device.deviceId <= 0,
      )
    ) {
      throw new Error("Lista Cloud de dispositivos inválida.");
    }
    cloudIds = new Set(response.devices.map((device) => device.deviceId));
  } catch {
    // Uma falha de rede/token NÃO significa que um equipamento é desconhecido.
    // Não registramos aqui mensagens de erro que possam conter dados Cloud.
  }

  const threshold = Date.now() - 5 * 60_000;
  const devices = local.map((device) => ({
    ...device,
    detectedRecently: device.lastSeenAt.getTime() >= threshold,
    cloudRegistration: (
      cloudIds === null
        ? "unavailable"
        : cloudIds.has(device.serialNumber)
          ? "matched"
          : "not_in_account"
    ) as CloudRegistration,
  }));
  const matchedCloud =
    cloudIds === null
      ? null
      : devices.filter((device) => device.cloudRegistration === "matched").length;

  const localSerials = new Set(local.map((device) => device.serialNumber));
  // Alias constante: mantém o narrowing mesmo dentro dos callbacks.
  const cloudSet = cloudIds;
  const cloudOnlySerials =
    cloudSet === null
      ? null
      : [...cloudSet].filter((serial) => !localSerials.has(serial)).sort((a, b) => a - b);
  const localOnlySerials =
    cloudSet === null
      ? null
      : local
          .filter((device) => !cloudSet.has(device.serialNumber))
          .map((device) => device.serialNumber);
  const lastDiscoveryAt = local.length
    ? new Date(Math.max(...local.map((device) => device.lastSeenAt.getTime()))).toISOString()
    : null;

  return {
    cloud: {
      available: cloudIds !== null,
      accountDeviceCount: cloudIds?.size ?? null,
      cloudOnlySerials,
      localOnlySerials,
    },
    summary: {
      total: devices.length,
      recentlySeen: devices.filter((device) => device.detectedRecently).length,
      lastDiscoveryAt,
      pending: devices.filter((device) => device.status === "PENDING").length,
      approved: devices.filter((device) => device.status === "APPROVED").length,
      conflicts: devices.filter((device) => device.status === "CONFLICT").length,
      matchedCloud,
      localOnly: cloudIds === null ? null : devices.length - (matchedCloud ?? 0),
      cloudOnly: cloudIds === null ? null : cloudIds.size - (matchedCloud ?? 0),
    },
    devices,
  };
}
