import Link from "next/link";
import { notFound } from "next/navigation";
import { UserRole } from "@/generated/prisma/client";
import { requireRole } from "@/features/auth/guards/require-role";
import { getBriseInventoryDb } from "@/lib/brise-inventory-db";

export const dynamic = "force-dynamic";

const RECENT_MS = 5 * 60_000;

function formatDate(value: Date): string {
  return new Intl.DateTimeFormat("pt-BR", {
    timeZone: "America/Fortaleza",
    dateStyle: "short",
    timeStyle: "medium",
  }).format(value);
}

export default async function LocalInventoryPage() {
  // Esta página é exclusiva do desenvolvimento no notebook.
  if (process.env.NODE_ENV !== "development") notFound();
  await requireRole([UserRole.ADMIN]);

  const db = getBriseInventoryDb();
  const devices = await db.briseInventoryDevice.findMany({
    orderBy: { serialNumber: "asc" },
  });
  const now = Date.now();
  const recent = devices.filter(
    (device) => now - device.lastSeenAt.getTime() < RECENT_MS,
  ).length;
  const pending = devices.filter((device) => device.status === "PENDING").length;
  const conflicts = devices.filter((device) => device.status === "CONFLICT").length;

  return (
    <main className="min-h-screen bg-gradient-to-br from-slate-100 via-white to-blue-50 px-4 py-8 text-slate-900 sm:px-8">
      <div className="mx-auto max-w-[1280px]">
        <header className="rounded-3xl border border-slate-200 bg-white p-6 shadow-sm sm:p-8">
          <div className="flex flex-wrap items-start justify-between gap-4">
            <div>
              <p className="text-[11px] font-bold uppercase tracking-[0.18em] text-blue-700">
                Administração · Desenvolvimento local
              </p>
              <h1 className="mt-2 text-3xl font-bold tracking-tight">Inventário automático Brise</h1>
              <p className="mt-2 max-w-2xl text-sm leading-6 text-slate-500">
                Equipamentos descobertos por UDP e salvos no PostgreSQL local.
                Consulta somente de leitura, sem controle de ar-condicionado.
              </p>
            </div>
            <div className="flex flex-wrap gap-2">
              <Link href="/" className="rounded-xl border border-slate-200 px-4 py-3 text-sm font-semibold text-slate-600 hover:bg-slate-50">
                Voltar ao painel
              </Link>
              <a href="/admin/local-inventory" className="rounded-xl bg-blue-600 px-4 py-3 text-sm font-semibold text-white hover:bg-blue-700">
                Atualizar dados
              </a>
            </div>
          </div>
        </header>

        <section className="mt-5 grid gap-3 sm:grid-cols-2 lg:grid-cols-4" aria-label="Resumo do inventário">
          {[
            { label: "Inventariados", value: devices.length, tone: "text-slate-900" },
            { label: "Detectados recentemente", value: recent, tone: "text-emerald-700" },
            { label: "Pendentes", value: pending, tone: "text-amber-700" },
            { label: "Conflitos", value: conflicts, tone: "text-red-700" },
          ].map((item) => (
            <div key={item.label} className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
              <p className="text-xs font-semibold text-slate-500">{item.label}</p>
              <p className={`mt-2 text-3xl font-bold tabular-nums ${item.tone}`}>{item.value}</p>
            </div>
          ))}
        </section>

        <section className="mt-5 overflow-hidden rounded-3xl border border-slate-200 bg-white shadow-sm">
          <div className="border-b border-slate-100 px-5 py-5 sm:px-6">
            <h2 className="text-lg font-bold">Equipamentos descobertos</h2>
            <p className="mt-1 text-xs text-slate-500">
              Detectado recentemente = resposta UDP nos últimos 5 minutos;
              não indica se o ar-condicionado está ligado.
            </p>
          </div>
          <div className="max-h-[70vh] overflow-auto">
            <table className="w-full min-w-[860px] text-left text-[13px]">
              <thead className="sticky top-0 bg-slate-50 text-xs text-slate-500">
                <tr>
                  <th className="px-5 py-3">Equipamento</th>
                  <th className="px-5 py-3">Nº série</th>
                  <th className="px-5 py-3">IP observado</th>
                  <th className="px-5 py-3">Firmware</th>
                  <th className="px-5 py-3">Última detecção</th>
                  <th className="px-5 py-3">Status do inventário</th>
                </tr>
              </thead>
              <tbody>
                {devices.map((device) => {
                  const seen = now - device.lastSeenAt.getTime() < RECENT_MS;
                  const statusLabel = {
                    PENDING: "Pendente",
                    APPROVED: "Aprovado",
                    CONFLICT: "Conflito",
                    BLOCKED: "Bloqueado",
                  }[device.status];
                  return (
                    <tr key={device.serialNumber} className="border-t border-slate-100 hover:bg-slate-50/70">
                      <td className="px-5 py-3">
                        <p className="font-semibold text-slate-900">{device.name || "Sem nome"}</p>
                        <p className="mt-1 text-xs text-slate-400">{device.model}</p>
                      </td>
                      <td className="px-5 py-3 font-mono">{device.serialNumber}</td>
                      <td className="px-5 py-3 font-mono text-slate-600">{device.ipAddress}</td>
                      <td className="px-5 py-3 font-mono text-slate-600">{device.firmware || "—"}</td>
                      <td className="px-5 py-3">
                        <span className="flex items-center gap-2">
                          <span className={`h-2 w-2 rounded-full ${seen ? "bg-emerald-500" : "bg-slate-300"}`} aria-hidden="true" />
                          {seen ? "Recente" : "Não recente"}
                        </span>
                        <p className="mt-1 text-xs text-slate-500">{formatDate(device.lastSeenAt)}</p>
                      </td>
                      <td className="px-5 py-3">
                        <span className={`inline-flex rounded-full px-2.5 py-1 text-xs font-semibold ${
                          device.status === "CONFLICT"
                            ? "bg-red-50 text-red-700"
                            : device.status === "APPROVED"
                              ? "bg-emerald-50 text-emerald-700"
                              : device.status === "BLOCKED"
                                ? "bg-slate-100 text-slate-600"
                                : "bg-amber-50 text-amber-700"
                        }`}>{statusLabel}</span>
                      </td>
                    </tr>
                  );
                })}
                {devices.length === 0 && (
                  <tr><td colSpan={6} className="p-12 text-center text-slate-500">
                    Nenhum equipamento registrado. Execute npm run inventory:scan.
                  </td></tr>
                )}
              </tbody>
            </table>
          </div>
        </section>
        <p className="mt-4 text-xs text-slate-500">
          Descoberta UDP não autentica o dispositivo nem autoriza controles físicos.
          Esta página não envia comandos.
        </p>
      </div>
    </main>
  );
}
