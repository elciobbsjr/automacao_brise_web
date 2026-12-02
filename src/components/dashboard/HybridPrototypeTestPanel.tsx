"use client";

import { useState, type FormEvent } from "react";

type PreviewResult = {
  simulated: boolean;
  commandSent: boolean;
  deviceId: number;
  method: string;
  resource: string;
  configuredWriteMode: string;
  plannedSource: "cloud" | "local";
  localCandidateAvailable: boolean;
  localIp: string | null;
  cloudAccountMatched: boolean;
  notice: string;
};

export function HybridPrototypeTestPanel({ initialSerial }: {
  initialSerial: number | null;
}) {
  const [serial, setSerial] = useState(String(initialSerial ?? ""));
  const [method, setMethod] = useState<"GET" | "PUT" | "POST" | "DELETE">("GET");
  const [resource, setResource] = useState<"parameters" | "variables" | "configs" | "schedules">("parameters");
  const [result, setResult] = useState<PreviewResult | null>(null);
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(false);

  async function preview(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setResult(null);
    setError("");
    const deviceId = Number(serial);
    if (!Number.isSafeInteger(deviceId) || deviceId <= 0) {
      setError("Digite um número de série válido.");
      return;
    }
    setLoading(true);
    try {
      const response = await fetch("/api/brise/hybrid/preview", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ deviceId, method, resource }),
      });
      const data = await response.json() as PreviewResult & { error?: string };
      if (!response.ok) throw new Error(data.error ?? "Falha na simulação.");
      setResult(data);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Erro na simulação.");
    } finally {
      setLoading(false);
    }
  }

  return (
    <section className="mt-5 rounded-3xl border border-slate-200 bg-white p-5 shadow-sm sm:p-6">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 className="text-base font-bold text-slate-900">Diagnóstico do transporte híbrido</h2>
          <p className="mt-1 max-w-2xl text-xs leading-5 text-slate-500">
            Simule a escolha entre Cloud e LAN antes de usar os controles do painel.
            Esta simulação não envia comandos para o ar-condicionado.
          </p>
        </div>
        <span className="rounded-lg bg-slate-100 px-3 py-1.5 text-xs font-bold text-slate-600">
          Sem alterações físicas
        </span>
      </div>
      <form onSubmit={preview} className="mt-4 grid gap-3 sm:grid-cols-[minmax(0,1fr)_140px_160px_auto] sm:items-end">
        <label className="text-xs font-semibold text-slate-600">
          Número de série
          <input value={serial} onChange={(event) => setSerial(event.target.value)}
            inputMode="numeric" required placeholder="Nº de série"
            className="mt-1.5 h-11 w-full rounded-xl border border-slate-200 bg-white px-3 font-mono text-sm text-slate-900" />
        </label>
        <label className="text-xs font-semibold text-slate-600">
          Método
          <select value={method}
            onChange={(event) => setMethod(event.target.value as typeof method)}
            className="mt-1.5 h-11 w-full rounded-xl border border-slate-200 bg-white px-3 text-sm text-slate-900">
            <option value="GET">Ler</option>
            <option value="PUT">Alterar</option>
            <option value="POST">Criar</option>
            <option value="DELETE">Excluir</option>
          </select>
        </label>
        <label className="text-xs font-semibold text-slate-600">
          Recurso
          <select value={resource}
            onChange={(event) => setResource(event.target.value as typeof resource)}
            className="mt-1.5 h-11 w-full rounded-xl border border-slate-200 bg-white px-3 text-sm text-slate-900">
            <option value="parameters">Parâmetros</option>
            <option value="variables">Variáveis</option>
            <option value="configs">Configurações</option>
            <option value="schedules">Agendamentos</option>
          </select>
        </label>
        <button disabled={loading} type="submit"
          className="h-11 rounded-xl bg-blue-600 px-5 text-sm font-bold text-white hover:bg-blue-700 disabled:opacity-50">
          {loading ? "Verificando..." : "Simular rota"}
        </button>
      </form>
      {error && <p role="alert" className="mt-3 text-xs text-red-700">{error}</p>}
      {result && (
        <div className="mt-4 grid gap-3 rounded-2xl border border-blue-100 bg-blue-50/50 p-4 text-xs text-slate-700 sm:grid-cols-3">
          <div>
            <p className="font-semibold text-slate-500">Destino previsto</p>
            <p className="mt-1 text-base font-bold text-blue-800">
              {result.plannedSource === "local" ? "Rede local" : "Cloud"}
            </p>
          </div>
          <div>
            <p className="font-semibold text-slate-500">Candidato local</p>
            <p className="mt-1 text-sm font-bold text-slate-800">
              {result.localCandidateAvailable
                ? "Validado para o protótipo" : "Não disponível"}
            </p>
            {result.localIp && <p className="mt-1 font-mono text-slate-500">{result.localIp}</p>}
          </div>
          <div>
            <p className="font-semibold text-slate-500">Simulação</p>
            <p className="mt-1 text-sm font-bold text-slate-800">
              Nenhum comando enviado
            </p>
            <p className="mt-1 text-slate-500">
              Modo de escrita: {result.configuredWriteMode}
            </p>
          </div>
        </div>
      )}
    </section>
  );
}
