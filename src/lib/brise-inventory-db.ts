import "server-only";

import { PrismaPg } from "@prisma/adapter-pg";
import { PrismaClient } from "@/generated/prisma/client";

const globalInventory = globalThis as unknown as {
  briseInventoryPrisma?: PrismaClient;
};

/**
 * Base exclusiva do inventário local em desenvolvimento.
 * A base de usuários e auditoria atual (Neon) permanece intacta.
 */
export function getBriseInventoryDb(): PrismaClient {
  if (process.env.NODE_ENV !== "development") {
    throw new Error("Inventário experimental indisponível fora do ambiente de desenvolvimento.");
  }

  if (globalInventory.briseInventoryPrisma) {
    return globalInventory.briseInventoryPrisma;
  }

  const url = process.env.BRISE_LOCAL_DATABASE_URL;
  if (!url) {
    throw new Error("Configure BRISE_LOCAL_DATABASE_URL no .env.local.");
  }
  const parsed = new URL(url);
  if (
    parsed.protocol !== "postgresql:" ||
    !["localhost", "127.0.0.1"].includes(parsed.hostname) ||
    parsed.port !== "55432"
  ) {
    throw new Error("O inventário de desenvolvimento exige PostgreSQL em localhost:55432.");
  }
  const client = new PrismaClient({
    adapter: new PrismaPg({ connectionString: url }),
  });
  globalInventory.briseInventoryPrisma = client;
  return client;
}
