import { NextResponse } from "next/server";
import { z } from "zod";
import { requireApiRole } from "@/features/auth/guards/require-api-role";
import { ADMIN_ONLY_ROLES } from "@/features/auth/permissions/roles";
import { briseRequest } from "@/lib/brise-api";
import { getBriseInventoryDb } from "@/lib/brise-inventory-db";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const approval = z.object({
  serialNumber: z.number().int().positive(),
  macAddress: z.string().regex(/^([0-9a-f]{2}:){5}[0-9a-f]{2}$/i),
  source: z.enum(["physical_label", "it_asset_register"]),
  note: z.string().trim().min(5).max(300),
  independentlyVerified: z.literal(true),
}).strict();

/** Registro de verificação independente. Nenhuma operação de controle. */
export async function POST(request: Request) {
  if (process.env.NODE_ENV !== "development") {
    return NextResponse.json({ error: "Não disponível." }, { status: 404 });
  }
  if (request.headers.get("origin") !== new URL(request.url).origin) {
    return NextResponse.json({ error: "Origem não permitida." }, { status: 403 });
  }
  const permission = await requireApiRole(ADMIN_ONLY_ROLES);
  if (!permission.ok) return permission.response;
  let input: unknown;
  try { input = await request.json(); }
  catch { return NextResponse.json({ error: "JSON inválido." }, { status: 400 }); }
  const parsed = approval.safeParse(input);
  if (!parsed.success || !Number.isSafeInteger(parsed.data.serialNumber)) {
    return NextResponse.json({ error: "Verifique o serial, MAC e os dados de revisão." }, { status: 400 });
  }

  const { serialNumber, source, note } = parsed.data;
  const mac = parsed.data.macAddress.toUpperCase();
  let registeredInCloud = false;
  try {
    const cloud = await briseRequest<{ devices: Array<{ deviceId: number }> }>(
      "/user/devices", { signal: AbortSignal.timeout(6000) },
    );
    if (!Array.isArray(cloud.devices) || cloud.devices.some(
      (item) => !Number.isSafeInteger(item.deviceId) || item.deviceId <= 0,
    )) throw new Error("Lista Cloud inválida.");
    registeredInCloud = cloud.devices.some((item) => item.deviceId === serialNumber);
  } catch {
    return NextResponse.json({
      error: "Cloud indisponível; não é possível aprovar a identidade.",
    }, { status: 503 });
  }
  if (!registeredInCloud) {
    return NextResponse.json({
      error: "O número de série não consta na conta Cloud consultada.",
    }, { status: 409 });
  }

  try {
    const db = getBriseInventoryDb();
    const device = await db.briseInventoryDevice.findUnique({
      where: { serialNumber },
    });
    if (!device || device.status !== "PENDING" || device.conflictAt !== null) {
      return NextResponse.json({
        error: "Equipamento inexistente, bloqueado ou não pendente.",
      }, { status: 409 });
    }
    if (device.macAddress !== mac) {
      return NextResponse.json({
        error: "O MAC conferido não corresponde ao MAC observado. Não aprovado.",
      }, { status: 409 });
    }
    const lastFiveMinutes = new Date(Date.now() - 5 * 60_000);
    if (device.lastSeenAt < lastFiveMinutes) {
      return NextResponse.json({
        error: "Dispositivo não detectado recentemente. Atualize a descoberta.",
      }, { status: 409 });
    }

    await db.$transaction(async (tx) => {
      const updated = await tx.briseInventoryDevice.updateMany({
        where: {
          serialNumber,
          macAddress: mac,
          status: "PENDING",
          conflictAt: null,
          lastSeenAt: { gte: lastFiveMinutes },
          ipAddress: device.ipAddress,
        },
        data: { status: "APPROVED" },
      });
      if (updated.count !== 1) throw new Error("Cadastro alterado durante revisão.");
      await tx.auditLog.create({
        data: {
          actorId: null,
          actorName: permission.user.name,
          actorEmail: permission.user.email,
          action: "APPROVE_LOCAL_DEVICE_IDENTITY",
          resource: "DEVICE",
          resourceId: String(serialNumber),
          description: "Verificação administrativa da identidade do dispositivo.",
          metadata: {
            verifiedMac: mac,
            ipAtVerification: device.ipAddress,
            source,
            note,
          },
        },
      });
    });
    return NextResponse.json({
      success: true, serialNumber, status: "APPROVED",
      message: "Identidade revisada. Nenhum comando de controle foi habilitado.",
    }, { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    console.error("[brise-local] Revisão falhou:", error);
    return NextResponse.json({
      error: "Não foi possível concluir a revisão. Atualize o inventário.",
    }, { status: 503 });
  }
}
