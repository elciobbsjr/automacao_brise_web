import "server-only";

import { getBriseInventoryDb } from "@/lib/brise-inventory-db";
import { isDiscoveredOnCurrentNetwork } from "@/lib/brise-network";
import type { DashboardDevice } from "@/types/dashboard";

/**
 * Overlay informativo para o dashboard no next dev: não envia HTTP
 * ou credenciais a endereços UDP, não altera estado ou permissões.
 * A existência de série/nome no anúncio não prova identidade física.
 */
function normalizeName(name: string): string {
  return name.normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .trim()
    .replace(/\s+/g, " ")
    .toUpperCase();
}

export async function addLocalDiscoveryToDashboard(
  devices: DashboardDevice[],
): Promise<DashboardDevice[]> {
  if (process.env.NODE_ENV !== "development") return devices;

  try {
    const db = getBriseInventoryDb();
    const local = await db.briseInventoryDevice.findMany({
      where: {
        serialNumber: { in: devices.map((device) => device.deviceId) },
      },
      select: {
        serialNumber: true,
        name: true,
        status: true,
        lastSeenAt: true,
        observedViaIp: true,
        ipAddress: true,
      },
    });
    const bySerial = new Map(local.map((item) => [item.serialNumber, item]));
    const cutoff = Date.now() - 5 * 60_000;

    return devices.map((device) => {
      const discovered = bySerial.get(device.deviceId);

      if (!discovered ||
        !discovered.observedViaIp ||
        !isDiscoveredOnCurrentNetwork(
          discovered.ipAddress, discovered.observedViaIp)) {
        return {
          ...device,
          localDiscovery: { kind: "not_detected" as const },
        };
      }

      const cloudName = device.config?.name?.trim() ?? "";
      const localName = discovered.name.trim();
      const nameMatches =
        cloudName && localName
          ? normalizeName(cloudName) === normalizeName(localName)
          : null;
      const unsafeOrConflicting =
        discovered.status === "CONFLICT" ||
        discovered.status === "BLOCKED" ||
        nameMatches === false;

      const kind = unsafeOrConflicting
        ? "identity_conflict" as const
        : nameMatches === null
          ? "name_unverified" as const
          : discovered.lastSeenAt.getTime() >= cutoff
            ? "recent" as const
            : "previously_seen" as const;

      return {
        ...device,
        localDiscovery: {
          kind,
          lastSeenAt: discovered.lastSeenAt.toISOString(),
        },
      };
    });
  } catch {
    // A indisponibilidade do PostgreSQL LAN não pode derrubar o Cloud.
    return devices;
  }
}
