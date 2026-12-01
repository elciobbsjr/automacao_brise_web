import { NextResponse } from "next/server";
import { requireApiRole } from "@/features/auth/guards/require-api-role";
import { ADMIN_ONLY_ROLES } from "@/features/auth/permissions/roles";
import { getBriseInventoryDb } from "@/lib/brise-inventory-db";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * Inventário dinâmico observado no broadcast UDP.
 * Somente consulta administrativa local (sem controle físico).
 * PENDING não equivale a autorização para comandar o equipamento.
 */
export async function GET() {
  if (process.env.NODE_ENV !== "development") {
    return NextResponse.json({ error: "Não disponível." }, { status: 404 });
  }

  const permission = await requireApiRole(ADMIN_ONLY_ROLES);
  if (!permission.ok) return permission.response;

  try {
    const db = getBriseInventoryDb();
    const devices = await db.briseInventoryDevice.findMany({
      select: {
        serialNumber: true,
        name: true,
        model: true,
        firmware: true,
        ipAddress: true,
        macAddress: true,
        ssid: true,
        status: true,
        firstSeenAt: true,
        lastSeenAt: true,
        conflictAt: true,
      },
      orderBy: { serialNumber: "asc" },
    });

    const freshThreshold = Date.now() - 5 * 60_000;
    const records = devices.map((device) => ({
      ...device,
      // Detectado recentemente, não significa ar-condicionado ligado.
      detectedRecently: device.lastSeenAt.getTime() >= freshThreshold,
    }));

    return NextResponse.json({
      total: records.length,
      detectedRecently: records.filter((item) => item.detectedRecently).length,
      pending: records.filter((item) => item.status === "PENDING").length,
      approved: records.filter((item) => item.status === "APPROVED").length,
      conflicts: records.filter((item) => item.status === "CONFLICT").length,
      devices: records,
    }, {
      headers: { "Cache-Control": "no-store, max-age=0" },
    });
  } catch (error) {
    console.error("[brise-inventory] Falha ao consultar banco local:", error);
    return NextResponse.json(
      { error: "Não foi possível consultar o inventário local." },
      { status: 503 },
    );
  }
}
