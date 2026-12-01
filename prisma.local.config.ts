import { config } from "dotenv";
import { defineConfig } from "prisma/config";

// Nunca usa o DATABASE_URL_UNPOOLED do Neon.
config({ path: ".env.local" });
const url = process.env.BRISE_LOCAL_DATABASE_URL;
if (!url) throw new Error("Configure BRISE_LOCAL_DATABASE_URL em .env.local.");
const parsed = new URL(url);
if (
  parsed.protocol !== "postgresql:" ||
  !["127.0.0.1", "localhost"].includes(parsed.hostname) ||
  parsed.port !== "55432"
) {
  throw new Error("O comando local só aceita PostgreSQL no notebook (127.0.0.1:55432).");
}

export default defineConfig({
  schema: "prisma/schema.prisma",
  migrations: { path: "prisma/migrations" },
  datasource: { url },
});
