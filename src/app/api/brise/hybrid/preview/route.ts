import { NextResponse } from "next/server";
import { z } from "zod";
import { requireApiRole } from "@/features/auth/guards/require-api-role";
import { ADMIN_ONLY_ROLES } from "@/features/auth/permissions/roles";
import { resolveDynamicLocalDevice } from "@/lib/brise-local-resolver";
import { getBriseCloudDeviceIds } from "@/lib/brise-cloud-catalog";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const requestSchema = z.object({
  deviceId: z.number().int().positive(),
  method: z.enum(["GET", "PUT", "POST", "DELETE"]),
  resource: z.enum(["parameters", "variables", "configs", "schedules"]),
}).strict();

/**
 * Apenas planeja o transporte. Não chama PUT, POST ou DELETE no Brise.
 * Útil para validar o caminho antes de clicar no controle real.
 */
export async function POST(request: Request) {
  if (process.env.NODE_ENV !== "development") {
    return NextResponse.json({ error: "Disponível apenas em desenvolvimento." }, { status: 404 });
  }
  if (request.headers.get("origin") !== new URL(request.url).origin) {
    return NextResponse.json({ error: "Origem não permitida." }, { status: 403 });
  }
  const auth = await requireApiRole(ADMIN_ONLY_ROLES);
  if (!auth.ok) return auth.response;

  let body: unknown;
  try { body = await request.json(); }
  catch { return NextResponse.json({ error: "JSON inválido." }, { status: 400 }); }
  const input = requestSchema.safeParse(body);
  if (!input.success) {
    return NextResponse.json({ error: "Parâmetros da simulação inválidos." }, { status: 400 });
  }
  const { deviceId, method, resource } = input.data;
  const localWrite = process.env.BRISE_LOCAL_WRITE_MODE === "local" &&
    process.env.BRISE_LOCAL_PROTOTYPE_ENABLED === "true" &&
    process.env.BRISE_LOCAL_FALLBACK_ENABLED === "true";
  const localRead = process.env.BRISE_LOCAL_READ_PREFERRED === "true" &&
    process.env.BRISE_LOCAL_PROTOTYPE_ENABLED === "true" &&
    process.env.BRISE_LOCAL_FALLBACK_ENABLED === "true";

  let localTarget = null;
  try {
    localTarget = await resolveDynamicLocalDevice(deviceId);
  } catch { /* Diagnóstico deve continuar disponível. */ }

  let registeredInCloud = false;
  try {
    registeredInCloud = (await getBriseCloudDeviceIds()).includes(deviceId);
  } catch {
    // Catálogo Cloud pode estar offline. O destino local não é presumido.
  }
  const source = localTarget &&
    ((method === "GET" && localRead) || (method !== "GET" && localWrite))
    ? "local" : "cloud";

  return NextResponse.json({
    simulated: true,
    commandSent: false,
    deviceId,
    method,
    resource,
    configuredWriteMode: process.env.BRISE_LOCAL_WRITE_MODE ?? "cloud",
    plannedSource: source,
    localCandidateAvailable: Boolean(localTarget),
    localIp: localTarget?.ip ?? null,
    cloudAccountMatched: registeredInCloud,
    notice: "Simulação de rota. Nenhum comando foi enviado ao dispositivo.",
  }, { headers: { "Cache-Control": "no-store" } });
}
