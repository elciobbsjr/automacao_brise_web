"use client";

import { useRouter } from "next/navigation";
import { useState, type FormEvent } from "react";

export function LocalIdentityReviewForm({ serialNumber }: { serialNumber: number }) {
  const router = useRouter();
  const [macAddress, setMacAddress] = useState("");
  const [source, setSource] = useState<"physical_label" | "it_asset_register">(
    "physical_label",
  );
  const [note, setNote] = useState("");
  const [confirmed, setConfirmed] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (loading) return;
    setLoading(true);
    setError("");
    try {
      const response = await fetch("/api/brise/local-inventory/review", {
        method: "POST",
        credentials: "same-origin",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          serialNumber,
          macAddress: macAddress.trim(),
          source,
          note: note.trim(),
          independentlyVerified: confirmed,
        }),
      });
      const result = (await response.json()) as {
        success?: boolean;
        error?: string;
      };
      if (!response.ok || !result.success) {
        throw new Error(result.error || "Não foi possível registrar a conferência.");
      }
      router.push("/admin/local-inventory");
      router.refresh();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Erro ao registrar conferência.");
    } finally {
      setLoading(false);
    }
  }

  return (
    <form onSubmit={handleSubmit} className="mt-6 space-y-5">
      <div>
        <label htmlFor="verified-mac" className="block text-sm font-bold text-slate-800">
          MAC conferido independentemente
        </label>
        <p className="mt-1 text-xs leading-5 text-slate-500">
          Leia o MAC na etiqueta física do Brise ou no patrimônio validado pela TI.
          Não copie o MAC da resposta UDP ou do banco de dados.
        </p>
        <input id="verified-mac" type="text" required autoComplete="off"
          placeholder="AA:BB:CC:DD:EE:FF"
          value={macAddress} onChange={(event) => setMacAddress(event.target.value)}
          className="mt-2 w-full rounded-xl border border-slate-300 px-4 py-3 font-mono text-sm text-slate-800 focus:border-blue-500 focus:outline-none" />
      </div>

      <div>
        <label htmlFor="verification-source" className="block text-sm font-bold text-slate-800">
          Fonte da conferência
        </label>
        <select id="verification-source" value={source}
          onChange={(event) => setSource(event.target.value as "physical_label" | "it_asset_register")}
          className="mt-2 w-full rounded-xl border border-slate-300 bg-white px-4 py-3 text-sm">
          <option value="physical_label">Etiqueta física do equipamento</option>
          <option value="it_asset_register">Inventário patrimonial da TI</option>
        </select>
      </div>

      <div>
        <label htmlFor="verification-note" className="block text-sm font-bold text-slate-800">
          Referência / justificativa da verificação
        </label>
        <textarea id="verification-note" rows={3} required minLength={5} maxLength={300}
          placeholder="Ex.: conferência presencial pela equipe responsável..."
          value={note} onChange={(event) => setNote(event.target.value)}
          className="mt-2 w-full rounded-xl border border-slate-300 px-4 py-3 text-sm focus:border-blue-500 focus:outline-none" />
      </div>

      <label className="flex items-start gap-3 text-sm leading-6 text-slate-700">
        <input type="checkbox" checked={confirmed}
          onChange={(event) => setConfirmed(event.target.checked)}
          required className="mt-1 h-4 w-4 accent-blue-600" />
        Confirmo que verifiquei a identidade em uma fonte independente e possuo
        autorização para registrar esta conferência.
      </label>
      {error && (
        <p role="alert" className="rounded-xl border border-red-200 bg-red-50 p-3 text-sm text-red-700">
          {error}
        </p>
      )}
      <button type="submit" disabled={loading || !confirmed}
        className="rounded-xl bg-blue-600 px-5 py-3 text-sm font-bold text-white hover:bg-blue-700 disabled:cursor-not-allowed disabled:opacity-50">
        {loading ? "Registrando..." : "Registrar verificação"}
      </button>
    </form>
  );
}
