import { config } from "dotenv";
import { PrismaPg } from "@prisma/adapter-pg";
import { PrismaClient } from "../src/generated/prisma/client";
import {
  getActiveBriseNetworks,
  isDiscoveredOnCurrentNetwork,
} from "../src/lib/brise-network";

config({ path: ".env.local" });

async function main() {
  const url = process.env.BRISE_LOCAL_DATABASE_URL;
  if (!url) throw new Error("BRISE_LOCAL_DATABASE_URL não configurada.");
  const parsed = new URL(url);
  if (parsed.protocol !== "postgresql:" ||
      !["localhost", "127.0.0.1"].includes(parsed.hostname) ||
      parsed.port !== "55432") {
    throw new Error("Diagnóstico somente do PostgreSQL local.");
  }

  const networks = getActiveBriseNetworks();
  console.log("\nInterfaces LAN identificadas:");
  if (!networks.length) console.log("Nenhuma interface privada ativa.");
  for (const network of networks) {
    console.log("  " + network.interfaceName + " | " + network.address +
      " | " + network.cidr + " | broadcast " + network.broadcast);
  }

  const prisma = new PrismaClient({
    adapter: new PrismaPg({ connectionString: url }),
  });
  try {
    const users = await prisma.user.count();
    const items = await prisma.briseInventoryDevice.findMany({
      where: {
        lastSeenAt: { gte: new Date(Date.now() - 6 * 60_000) },
        conflictAt: null,
        status: { notIn: ["CONFLICT", "BLOCKED"] },
      },
      select: {
        serialNumber: true,
        ipAddress: true,
        observedViaIp: true,
      },
    });
    const active = items.filter(item =>
      item.observedViaIp &&
      isDiscoveredOnCurrentNetwork(item.ipAddress, item.observedViaIp));
    console.log("\nBanco local acessível.");
    console.log("Contas de login locais: " + users);
    console.log("Brises descobertos recentemente na rede atual: " + active.length);
    for (const device of active) {
      console.log("  #" + device.serialNumber + " | " + device.ipAddress);
    }
    console.log("\nNenhum comando foi enviado.");
  } finally {
    await prisma.$disconnect();
  }
}
main().catch(err => {
  console.error("[brise] Diagnóstico falhou:",
    err instanceof Error ? err.message : err);
  process.exitCode = 1;
});
