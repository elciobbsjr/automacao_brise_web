import { NextResponse } from "next/server";
import { requireApiRole } from "@/features/auth/guards/require-api-role";
import { ADMIN_ONLY_ROLES } from "@/features/auth/permissions/roles";
import { getActiveBriseNetworks } from "@/lib/brise-network";
import { getActiveLocalBriseIds } from "@/lib/brise-local-resolver";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** Diagnóstico local após login; não faz sondagem HTTP nem comandos. */
export async function GET() {
  if (process.env.NODE_ENV !== "development") {
    return NextResponse.json({ error: "Indisponível." }, { status: 404 });
  }
  const permission = await requireApiRole(ADMIN_ONLY_ROLES);
  if (!permission.ok) return permission.response;
  try {
    const ids = await getActiveLocalBriseIds();
    return NextResponse.json({
      authenticationDatabase: process.env.BRISE_LOCAL_RUNTIME_ENABLED === "true"
        ? "postgres-local" : "cloud-configured",
      discovery: "automatic",
      localControlConfigured: process.env.BRISE_LOCAL_WRITE_MODE === "local",
      connectedNetworks: getActiveBriseNetworks().map(network => ({
        interfaceName: network.interfaceName,
        cidr: network.cidr,
      })),
      activeLocalDeviceCount: ids.length,
      activeLocalSerialNumbers: ids,
    }, { headers: { "Cache-Control": "no-store" } });
  } catch {
    return NextResponse.json(
      { error: "Banco local ou rede indisponível." },
      { status: 503 },
    );
  }
}
