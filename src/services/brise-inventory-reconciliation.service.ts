import "server-only";

import { briseRequest } from "@/lib/brise-api";
import { getBriseInventoryDb } from "@/lib/brise-inventory-db";

/**
 * Concilia números de série observados pela LAN com a lista visível
 * ao token institucional. A lista Cloud NÃO é autoridade sobre MAC/IP
 * e nunca deve aprovar dispositivos automaticamente.
 */

type CloudIdentity = {
  name: string | null;
  model: string | null;
  mac: string | null;
};
export type AutoMatchStatus =
  | "metadata_matched"
  | "name_matched"
  | "serial_only"
  | "metadata_conflict"
  | "not_in_cloud"
  | "cloud_unavailable"
  | "blocked";

// Evita consultar dezenas de configurações a cada atualização da página.
const cloudConfigCache = new Map<number, {
  expiresAt: number;
  promise: Promise<CloudIdentity | null>;
}>();

function textField(value: unknown): string | null {
  return typeof value === "string" && value.trim() ? value.trim() : null;
}

function normalizeLabel(value: string): string {
  return value.normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .trim()
    .replace(/\s+/g, " ")
    .toUpperCase();
}
function normalizeMac(value: string): string | null {
  const normalized = value.replace(/[-:.]/g, "").toUpperCase();
  return /^[0-9A-F]{12}$/.test(normalized) ? normalized : null;
}

async function getCloudIdentity(serial: number): Promise<CloudIdentity | null> {
  const existing = cloudConfigCache.get(serial);
  if (existing && existing.expiresAt > Date.now()) return existing.promise;

  const promise = briseRequest<Record<string, unknown>>(
    "/device/" + serial + "/configs",
    { signal: AbortSignal.timeout(2200) },
  ).then((config) => {
    if (!config || typeof config !== "object" || Array.isArray(config)) {
      throw new Error("Configuração indisponível.");
    }
    return {
      name: textField(config.name) ?? textField(config.NOME),
      model: textField(config.model) ?? textField(config.MODEL),
      mac: textField(config.macAddress) ??
        textField(config.mac) ?? textField(config.MAC),
    };
  }).catch(() => null);

  cloudConfigCache.set(serial, {
    expiresAt: Date.now() + 15 * 60_000,
    promise,
  });
  void promise.then((value) => {
    if (!value && cloudConfigCache.get(serial)?.promise === promise) {
      cloudConfigCache.set(serial, {
        expiresAt: Date.now() + 60_000,
        promise,
      });
    }
  });
  return promise;
}

async function collectCloudIdentities(serials: number[]) {
  const identities = new Map<number, CloudIdentity | null>();
  const LIMIT = 6;
  for (let i = 0; i < serials.length; i += LIMIT) {
    const results = await Promise.all(
      serials.slice(i, i + LIMIT).map(async (serial) =>
        [serial, await getCloudIdentity(serial)] as const,
      ),
    );
    for (const [serial, identity] of results) {
      identities.set(serial, identity);
    }
  }
  return identities;
}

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

  const cloudSetForIdentities = cloudIds;
  const commonSerials = cloudSetForIdentities
    ? local.filter((item) => cloudSetForIdentities.has(item.serialNumber))
      .map((item) => item.serialNumber)
    : [];
  const identities = await collectCloudIdentities(commonSerials);

  const threshold = Date.now() - 5 * 60_000;
  const devices = local.map((device) => {
    const cloudRegistration: CloudRegistration = cloudIds === null
      ? "unavailable"
      : cloudIds.has(device.serialNumber)
        ? "matched" : "not_in_account";
    const identity = identities.get(device.serialNumber) ?? null;

    const nameMatch = identity?.name
      ? normalizeLabel(identity.name) === normalizeLabel(device.name) : null;
    const modelMatch = identity?.model
      ? normalizeLabel(identity.model) === normalizeLabel(device.model) : null;
    const cloudMac = identity?.mac ? normalizeMac(identity.mac) : null;
    const macMatch = cloudMac
      ? cloudMac === normalizeMac(device.macAddress) : null;

    let autoMatch: AutoMatchStatus = "serial_only";
    if (device.status === "BLOCKED" || device.status === "CONFLICT") {
      autoMatch = "blocked";
    } else if (cloudRegistration === "unavailable") {
      autoMatch = "cloud_unavailable";
    } else if (cloudRegistration === "not_in_account") {
      autoMatch = "not_in_cloud";
    } else if (nameMatch === false || modelMatch === false || macMatch === false) {
      autoMatch = "metadata_conflict";
    } else if (nameMatch === true && macMatch === true) {
      autoMatch = "metadata_matched";
    } else if (nameMatch === true) {
      autoMatch = "name_matched";
    }

    return {
      ...device,
      detectedRecently: device.lastSeenAt.getTime() >= threshold,
      cloudRegistration,
      autoMatch,
      cloudNameMatches: nameMatch,
      cloudModelMatches: modelMatch,
      cloudMacMatches: macMatch,
    };
  });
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
      autoMatched: devices.filter((item) =>
        item.autoMatch === "name_matched" ||
        item.autoMatch === "metadata_matched").length,
      metadataConflicts: devices.filter((item) =>
        item.autoMatch === "metadata_conflict" || item.autoMatch === "blocked").length,
      serialOnly: devices.filter((item) => item.autoMatch === "serial_only").length,
      localOnly: cloudIds === null ? null : devices.length - (matchedCloud ?? 0),
      cloudOnly: cloudIds === null ? null : cloudIds.size - (matchedCloud ?? 0),
    },
    devices,
  };
}
