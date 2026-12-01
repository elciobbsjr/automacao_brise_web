/**
 * Worker de inventário: apenas UDP + PostgreSQL local.
 * Não envia comandos, não cadastra usuários, não roda na Vercel.
 */
import { config } from "dotenv";
import { PrismaPg } from "@prisma/adapter-pg";
import { PrismaClient } from "../src/generated/prisma/client";
import { discoverBrises, type DiscoveredBrise } from "../src/lib/brise-discovery-core";

config({ path: ".env.local" });

function assertLocalDb(url: string | undefined): asserts url is string {
  if (!url) throw new Error("BRISE_LOCAL_DATABASE_URL ausente.");
  const parsed = new URL(url);
  if (
    parsed.protocol !== "postgresql:" ||
    !["127.0.0.1", "localhost"].includes(parsed.hostname) ||
    parsed.port !== "55432"
  ) {
    throw new Error("Por segurança, inventário somente em 127.0.0.1:55432.");
  }
}

async function persist(prisma: PrismaClient, item: DiscoveredBrise) {
  const current = await prisma.briseInventoryDevice.findUnique({
    where: { serialNumber: item.deviceId },
  });
  if (current && current.macAddress !== item.mac) {
    await prisma.briseInventoryDevice.update({
      where: { serialNumber: item.deviceId },
      data: { status: "CONFLICT", conflictAt: new Date() },
    });
    return "conflict";
  }

  const sameMac = await prisma.briseInventoryDevice.findUnique({
    where: { macAddress: item.mac },
  });
  if (sameMac && sameMac.serialNumber !== item.deviceId) {
    await prisma.briseInventoryDevice.update({
      where: { serialNumber: sameMac.serialNumber },
      data: { status: "CONFLICT", conflictAt: new Date() },
    });
    return "conflict";
  }

  const values = {
    ipAddress: item.ip,
    name: item.name,
    model: item.model,
    firmware: item.firmware,
    ssid: item.ssid,
    rssi: item.rssi,
    lastSeenAt: new Date(),
  };

  // Não confiar automaticamente em novo IP/SSID/modelo de identidade aprovada.
  if (
    current?.status === "APPROVED" &&
    (current.ipAddress !== item.ip ||
      current.ssid !== item.ssid ||
      current.model !== item.model)
  ) {
    const changed = await prisma.briseInventoryDevice.updateMany({
      where: {
        serialNumber: item.deviceId,
        status: "APPROVED",
        ipAddress: current.ipAddress,
      },
      data: { ...values, status: "PENDING" },
    });
    if (changed.count === 1) {
      await prisma.auditLog.create({
        data: {
          actorName: "Inventário automático",
          actorEmail: "sistema-local",
          action: "LOCAL_DEVICE_ENDPOINT_CHANGED",
          resource: "DEVICE",
          resourceId: String(item.deviceId),
          description: "IP, SSID ou modelo mudou; revalidação necessária.",
          metadata: { previousIp: current.ipAddress, newIp: item.ip },
        },
      });
      return "updated";
    }
  }
  await prisma.briseInventoryDevice.upsert({
    where: { serialNumber: item.deviceId },
    create: {
      serialNumber: item.deviceId,
      macAddress: item.mac,
      ...values,
      status: "PENDING",
    },
    update: values,
  });
  return current ? "updated" : "created";
}

async function scan(prisma: PrismaClient) {
  const devices = await discoverBrises({ timeoutMs: 5000 });
  let created = 0, updated = 0, conflicts = 0;
  for (const item of devices) {
    const result = await persist(prisma, item);
    if (result === "created") created++;
    else if (result === "updated") updated++;
    else conflicts++;
  }
  console.log(
    `[${new Date().toISOString()}] Detectados: ${devices.length}; ` +
    `novos: ${created}; atualizados: ${updated}; conflitos: ${conflicts}.`
  );
}

async function main() {
  const url = process.env.BRISE_LOCAL_DATABASE_URL;
  assertLocalDb(url);
  if (!process.env.BRISE_DISCOVERY_BROADCAST) {
    throw new Error("Configure BRISE_DISCOVERY_BROADCAST no .env.local.");
  }
  const prisma = new PrismaClient({
    adapter: new PrismaPg({ connectionString: url }),
  });
  const once = process.argv.includes("--once");
  try {
    do {
      try {
        await scan(prisma);
      } catch (error) {
        console.error("[inventario] Erro na descoberta:", error);
        if (once) throw error;
      }
      if (once) break;
      await new Promise<void>(resolve => setTimeout(resolve, 120000));
    } while (true);
  } finally {
    await prisma.$disconnect();
  }
}

main().catch(error => {
  console.error("[inventario] Falha:", error);
  process.exitCode = 1;
});
