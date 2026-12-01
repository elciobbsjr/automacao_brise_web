import { NextResponse } from "next/server";
import { requireApiRole } from "@/features/auth/guards/require-api-role";
import { ADMIN_ONLY_ROLES } from "@/features/auth/permissions/roles";
import { getBriseReconciledInventory } from "@/services/brise-inventory-reconciliation.service";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** Inventário administrativo e conciliação informativa, somente leitura. */
export async function GET() {
  if (process.env.NODE_ENV !== "development") {
    return NextResponse.json({ error: "Não disponível." }, { status: 404 });
  }

  const permission = await requireApiRole(ADMIN_ONLY_ROLES);
  if (!permission.ok) return permission.response;

  try {
    const result = await getBriseReconciledInventory();
    return NextResponse.json(result, {
      headers: { "Cache-Control": "no-store, max-age=0" },
    });
  } catch (error) {
    console.error("[brise-inventory] Erro ao consultar inventário local:", error);
    return NextResponse.json(
      { error: "Não foi possível consultar o inventário local." },
      { status: 503 },
    );
  }
}
