import "server-only";

import { PrismaPg } from "@prisma/adapter-pg";
import { PrismaClient } from "@/generated/prisma/client";

/**
 * Modo portátil: login, RBAC e auditoria usam o PostgreSQL do notebook.
 * Produção/Vercel continua usando DATABASE_URL (Neon), sem alterações.
 */
const useLocalRuntime =
  process.env.NODE_ENV === "development" &&
  process.env.BRISE_LOCAL_RUNTIME_ENABLED === "true";

function localConnectionString(): string {
  const raw = process.env.BRISE_LOCAL_DATABASE_URL;
  if (!raw) throw new Error("BRISE_LOCAL_DATABASE_URL ausente para modo offline.");
  const parsed = new URL(raw);
  if (parsed.protocol !== "postgresql:" ||
      !["127.0.0.1", "localhost"].includes(parsed.hostname) ||
      parsed.port !== "55432") {
    throw new Error("Modo local exige PostgreSQL em localhost:55432.");
  }
  return raw;
}

const globalPrisma = globalThis as unknown as {
  briseAuthPrisma?: PrismaClient;
  briseAuthDatabaseMode?: "local" | "cloud";
};

function createClient(): PrismaClient {
  const url = useLocalRuntime
    ? localConnectionString()
    : process.env.DATABASE_URL;
  if (!url) throw new Error("DATABASE_URL não configurada.");
  return new PrismaClient({
    adapter: new PrismaPg({ connectionString: url }),
  });
}

const mode = useLocalRuntime ? "local" : "cloud";
if (globalPrisma.briseAuthPrisma &&
    globalPrisma.briseAuthDatabaseMode !== mode) {
  // Uma mudança de ambiente em desenvolvimento exige recriar a conexão.
  void globalPrisma.briseAuthPrisma.$disconnect();
  globalPrisma.briseAuthPrisma = undefined;
}
export const prisma = globalPrisma.briseAuthPrisma ?? createClient();
if (process.env.NODE_ENV === "development") {
  globalPrisma.briseAuthPrisma = prisma;
  globalPrisma.briseAuthDatabaseMode = mode;
}
