import Link from "next/link";
import { notFound } from "next/navigation";
import { UserRole } from "@/generated/prisma/client";
import { requireRole } from "@/features/auth/guards/require-role";
import { getBriseReconciledInventory } from "@/services/brise-inventory-reconciliation.service";
import { LocalIdentityReviewForm } from "@/components/device/LocalIdentityReviewForm";

export const dynamic = "force-dynamic";

export default async function ReviewLocalDevice({
  params,
}: {
  params: Promise<{ serial: string }>;
}) {
  if (process.env.NODE_ENV !== "development") notFound();
  await requireRole([UserRole.ADMIN]);

  const { serial } = await params;
  if (!/^\d+$/.test(serial)) notFound();
  const serialNumber = Number(serial);
  if (!Number.isSafeInteger(serialNumber) || serialNumber <= 0) notFound();

  const inventory = await getBriseReconciledInventory();
  const device = inventory.devices.find((item) => item.serialNumber === serialNumber);
  if (!device) notFound();
  const canApprove =
    inventory.cloud.available &&
    device.cloudRegistration === "matched" &&
    device.status === "PENDING" &&
    device.detectedRecently &&
    device.conflictAt === null;

  return (
    <main className="min-h-screen bg-gradient-to-br from-slate-100 via-white to-blue-50 px-4 py-10 text-slate-900">
      <section className="mx-auto max-w-2xl rounded-3xl border border-slate-200 bg-white p-6 shadow-sm sm:p-8">
        <Link href="/admin/local-inventory" className="text-sm font-semibold text-blue-700">
          Voltar ao inventário
        </Link>
        <p className="mt-6 text-xs font-bold uppercase tracking-[0.15em] text-blue-700">
          Administração · Conferência de identidade
        </p>
        <h1 className="mt-2 text-2xl font-bold">Conferir identidade do Brise</h1>
        <p className="mt-2 text-sm leading-6 text-slate-600">
          {device.name || "Equipamento sem nome"} · Número de série {serialNumber}.
          A correspondência de número de série no Cloud não comprova o MAC físico.
        </p>
        <div className="mt-5 rounded-2xl bg-slate-50 p-4 text-sm text-slate-700">
          <p>IP observado: <strong className="font-mono">{device.ipAddress}</strong></p>
          <p className="mt-2">Modelo: <strong>{device.model || "Não informado"}</strong></p>
          <p className="mt-2">Cloud: <strong>
            {device.cloudRegistration === "matched" ? "mesmo número de série" : "não confirmado"}
          </strong></p>
          <p className="mt-2">Status do inventário: <strong>{device.status}</strong></p>
        </div>
        {canApprove ? (
          <LocalIdentityReviewForm serialNumber={serialNumber} />
        ) : (
          <p className="mt-5 rounded-xl border border-amber-200 bg-amber-50 p-4 text-sm text-amber-900">
            A conferência só pode ser registrada quando o equipamento estiver pendente,
            sem conflito, com detecção recente e cadastrado na conta Cloud.
          </p>
        )}
        <p className="mt-6 text-xs leading-5 text-slate-500">
          Esta aprovação só registra revisão administrativa e auditoria local;
          não habilita comandos de ligar/desligar, agendamentos ou alteração de parâmetros.
          O protocolo UDP/HTTP não fornece autenticação criptográfica forte do aparelho.
        </p>
      </section>
    </main>
  );
}
