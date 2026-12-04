import "server-only";

import { briseRequest, BriseApiError } from "@/lib/brise-api";
import {
  briseLocalRequest,
  hasLocalDevice,
  listLocalDeviceIdentities,
  type LocalDeviceIdentity,
  type BriseLocalResource,
} from "@/lib/brise-local-api";
import { resolveDynamicLocalDevice, getActiveLocalBriseIds } from "@/lib/brise-local-resolver";
import {
  getBriseCloudDeviceIds,
  localPrototypeEnabled,
} from "@/lib/brise-cloud-catalog";
import type { DeviceParameters } from "@/types/device-control";
import { parameterDifferences, type BriseParameterKey } from "@/lib/brise-parameter-confirmation";

export type BriseTransport = "cloud" | "local";
export interface BriseHybridResult<T> {
  source: BriseTransport;
  data: T;
  confirmed?: boolean;
  warning?: string;
}

type ReadableResource = Extract<
  BriseLocalResource,
  "configs" | "variables" | "parameters" | "schedules"
>;
const CLOUD_TIMEOUT_MS = 3_500;

function localEnabled(): boolean {
  return process.env.BRISE_LOCAL_FALLBACK_ENABLED === "true";
}

function preferLocalRead(): boolean {
  return process.env.NODE_ENV === "development" &&
    localEnabled() &&
    process.env.BRISE_LOCAL_READ_PREFERRED === "true";
}

type WriteMode = "cloud" | "local" | "fallback";

function writeMode(): WriteMode {
  if (!localPrototypeEnabled() || !localEnabled()) return "cloud";
  const configured = process.env.BRISE_LOCAL_WRITE_MODE;
  return configured === "local" || configured === "fallback"
    ? configured : "cloud";
}

function shouldFallback(error: unknown): boolean {
  if (error instanceof BriseApiError) {
    return error.status === 204 || error.status === 408 ||
      error.status === 429 || error.status >= 500;
  }
  if (error instanceof Error) {
    return error.name === "TimeoutError" ||
      error.name === "AbortError" || error instanceof TypeError;
  }
  return false;
}

async function getLocalTarget(
  deviceId: number,
): Promise<LocalDeviceIdentity | null> {
  if (!localEnabled()) return null;

  // O novo protótipo usa o inventário PostgreSQL; sem aprovação manual.
  if (localPrototypeEnabled()) {
    try {
      return await resolveDynamicLocalDevice(deviceId);
    } catch {
      // Uma falha no DB não pode fazer o sistema substituir o IP pelo JSON
      // legado (potencialmente desatualizado). O caller usará Cloud.
      return null;
    }
  }

  // Compatibilidade com o modo de teste anterior sem banco local.
  if (hasLocalDevice(deviceId)) {
    return listLocalDeviceIdentities()
      .find((device) => device.deviceId === deviceId) ?? null;
  }
  return null;
}

async function localRead<T>(
  target: LocalDeviceIdentity,
  resource: BriseLocalResource,
): Promise<BriseHybridResult<T>> {
  const data = await briseLocalRequest<T>(
    target.deviceId,
    resource,
    { method: "GET" },
    localPrototypeEnabled() ? target : undefined,
  );
  return { source: "local", data };
}

export async function getBriseDeviceData<T>(
  deviceId: number,
  resource: ReadableResource,
): Promise<BriseHybridResult<T>> {
  const target = await getLocalTarget(deviceId);

  // Quando a agenda é editada localmente, a listagem também vem da LAN,
  // evitando a UI mostrar a agenda Cloud ainda não sincronizada.
  let localError: unknown = null;
  if ((preferLocalRead() ||
    (resource === "schedules" && writeMode() === "local")) && target) {
    try {
      return await localRead<T>(target, resource);
    } catch (error) {
      localError = error;
      // Quando a LAN falha, o Cloud ainda pode estar disponível.
    }
  }

  try {
    const data = await briseRequest<T>(
      "/device/" + deviceId + "/" + resource,
      { signal: AbortSignal.timeout(CLOUD_TIMEOUT_MS) },
    );
    return { source: "cloud", data };
  } catch (error) {
    // Não repetir uma solicitação LAN que já esgotou as tentativas.
    if (localError) throw localError;
    if (!target || !shouldFallback(error)) throw error;
    return localRead<T>(target, resource);
  }
}

/**
 * A lista Cloud é sempre a referência, mesmo quando READ_PREFERRED=true.
 * Evita a regressão de limitar o dashboard aos dispositivos do JSON manual.
 * Em falha Cloud, o protótipo usa a lista Cloud previamente persistida.
 */
export async function getBriseDeviceIds(): Promise<number[]> {
  if (localPrototypeEnabled()) {
    const local = process.env.BRISE_LOCAL_FALLBACK_ENABLED === "true"
      ? await getActiveLocalBriseIds()
      : [];
    try {
      const cloud = await getBriseCloudDeviceIds();
      // Com internet: Cloud + Brises atualmente presentes na LAN, sem duplicar.
      return [...new Set([...cloud, ...local])].sort((a, b) => a - b);
    } catch (error) {
      if (!localEnabled()) throw error;
      // Offline ou credenciais Cloud indisponíveis: a sessão local tem
      // permissão independente e exibe SOMENTE esta LAN.
      void error;
      return local;
    }
  }
  try {
    const response = await briseRequest<{
      devices: Array<{ deviceId: number }>;
    }>("/user/devices", { signal: AbortSignal.timeout(CLOUD_TIMEOUT_MS) });
    if (!response || !Array.isArray(response.devices) ||
      response.devices.some((item) =>
        !Number.isSafeInteger(item.deviceId) || item.deviceId <= 0)) {
      throw new Error("Lista Cloud inválida.");
    }
    return response.devices.map((item) => item.deviceId);
  } catch (error) {
    if (!localEnabled() || !shouldFallback(error)) throw error;
    const legacy = listLocalDeviceIdentities();
    if (!legacy.length) throw error;
    return legacy.map((item) => item.deviceId);
  }
}

async function confirmLocalParameters(
  target: LocalDeviceIdentity,
  expected: DeviceParameters,
): Promise<BriseParameterKey[]> {
  const override = localPrototypeEnabled() ? target : undefined;
  let differences: BriseParameterKey[] = [
    "modeDevice", "modeAC", "fanSpeed", "setpointCool",
    "setpointHeat", "ecoCool", "ecoHeat",
  ];
  // O firmware pode aplicar o PUT de forma assíncrona. Aguardar novas
  // leituras em vez de decidir com apenas um GET imediatamente após PUT.
  for (const interval of [600, 1100, 1800, 2500]) {
    await new Promise<void>((resolve) => setTimeout(resolve, interval));
    try {
      const current = await briseLocalRequest<DeviceParameters>(
        target.deviceId, "parameters", { method: "GET" }, override,
      );
      differences = parameterDifferences(current, expected);
      if (differences.length === 0) return [];
    } catch {
      // GET temporariamente indisponível: nenhuma nova escrita automática.
    }
  }
  return differences;
}

async function confirmLocalPowerState(
  target: LocalDeviceIdentity,
  expectedOn: boolean,
): Promise<boolean> {
  const override = localPrototypeEnabled() ? target : undefined;
  // O campo variables.state é o mesmo utilizado para o status do cartão.
  // Não confundir confirmação de parâmetros com estado ligado/desligado.
  for (const interval of [500, 900, 1500, 2300]) {
    await new Promise<void>((resolve) => setTimeout(resolve, interval));
    try {
      const variables = await briseLocalRequest<{ state?: boolean }>(
        target.deviceId, "variables", { method: "GET" }, override,
      );
      if (variables?.state === expectedOn) return true;
    } catch {
      // O aparelho pode estar momentaneamente ocupado.
    }
  }
  return false;
}

async function setLocalParameters(
  target: LocalDeviceIdentity,
  expected: DeviceParameters,
): Promise<BriseHybridResult<void>> {
  const override = localPrototypeEnabled() ? target : undefined;

  let previousMode: number | null = null;
  // Evita enviar um PUT desnecessário quando o aparelho já está
  // configurado corretamente. Leitura prévia não aciona hardware.
  try {
    const before = await briseLocalRequest<DeviceParameters>(
      target.deviceId, "parameters", { method: "GET" }, override,
    );
    previousMode = before.modeDevice;
    if (parameterDifferences(before, expected).length === 0) {
      const powerChanged = expected.modeDevice === 0 ||
        before.modeDevice === 0;
      if (powerChanged) {
        const stateOk = await confirmLocalPowerState(
          target, expected.modeDevice !== 0,
        );
        return stateOk
          ? { source: "local", data: undefined, confirmed: true }
          : {
              source: "local", data: undefined, confirmed: false,
              warning: "Os parâmetros estão corretos, mas o estado ligado/desligado ainda não foi confirmado pelo Brise.",
            };
      }
      return { source: "local", data: undefined, confirmed: true };
    }
  } catch (error) {
    // O comando envia todos os campos. Sem leitura atual, pode haver
    // atualização involuntária de parâmetros antigos da interface.
    // A API de leitura já faz uma segunda tentativa se houver timeout.
    throw error;
  }

  let putError: unknown = null;
  try {
    await briseLocalRequest<void>(
      target.deviceId, "parameters",
      { method: "PUT", body: JSON.stringify(expected) }, override,
    );
  } catch (error) {
    putError = error;
    // O dispositivo pode ter aplicado o PUT antes do timeout TCP.
    // Não repetir PUT. Somente consultar o estado após a falha.
  }

  const differences = await confirmLocalParameters(target, expected);
  if (differences.length === 0) {
    const powerChanged = expected.modeDevice === 0 ||
      previousMode === 0;
    if (powerChanged) {
      const stateOk = await confirmLocalPowerState(
        target, expected.modeDevice !== 0,
      );
      if (!stateOk) {
        return {
          source: "local", data: undefined, confirmed: false,
          warning: "O Brise confirmou os parâmetros, mas ainda não confirmou o estado ligado/desligado (variables.state).",
        };
      }
    }
    return { source: "local", data: undefined, confirmed: true };
  }
  const fieldNames = differences.join(", ");
  console.warn(
    "[brise-control] Parâmetros não confirmados no aparelho #" +
    target.deviceId + ": " + fieldNames,
  );
  return {
    source: "local",
    data: undefined,
    confirmed: false,
    warning: putError
      ? "O envio local não foi confirmado. Valores ainda divergentes ou indisponíveis: " +
        fieldNames + ". Verifique o aparelho antes de reenviar."
      : "O comando foi aceito, mas os seguintes parâmetros não foram confirmados: " +
        fieldNames + ".",
  };
}

export async function updateBriseDeviceParameters(
  deviceId: number,
  next: DeviceParameters,
): Promise<BriseHybridResult<void>> {
  const target = await getLocalTarget(deviceId);
  const mode = writeMode();

  // Comando local de demonstração, disparado exclusivamente pela interface.
  if (mode === "local" && target) {
    return setLocalParameters(target, next);
  }

  try {
    await briseRequest<void>(
      "/device/" + deviceId + "/parameters",
      {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(next),
        signal: AbortSignal.timeout(CLOUD_TIMEOUT_MS),
      },
    );
    return { source: "cloud", data: undefined };
  } catch (error) {
    if (mode !== "fallback" || !target || !shouldFallback(error)) {
      throw error;
    }
    // Se o Cloud aplicou antes de expirar, o GET evita repetir o PUT local.
    return setLocalParameters(target, next);
  }
}

/**
 * Schedules: mesma API no Cloud e no firmware local.
 * O modo local escreve somente se a pessoa iniciar a ação na interface.
 * POST não faz fallback automático para evitar agendamentos duplicados
 * quando o Cloud recebe o comando antes de um timeout.
 */
export async function briseHybridDeviceRequest<T>(
  deviceId: number,
  resource: BriseLocalResource,
  options: RequestInit = {},
): Promise<BriseHybridResult<T>> {
  const method = (options.method ?? "GET").toUpperCase();

  if (method === "GET" && !resource.includes("/")) {
    return getBriseDeviceData<T>(
      deviceId, resource as ReadableResource,
    );
  }

  const target = await getLocalTarget(deviceId);
  let localError: unknown = null;
  if (method === "GET" &&
    (preferLocalRead() ||
      (resource.startsWith("schedules") && writeMode() === "local")) && target) {
    try { return await localRead<T>(target, resource); }
    catch (error) { localError = error; }
  }

  if (method !== "GET" && writeMode() === "local" && target) {
    const data = await briseLocalRequest<T>(
      deviceId, resource, options, localPrototypeEnabled() ? target : undefined,
    );
    return { source: "local", data };
  }

  try {
    const data = await briseRequest<T>(
      "/device/" + deviceId + "/" + resource,
      { ...options, signal: options.signal ?? AbortSignal.timeout(CLOUD_TIMEOUT_MS) },
    );
    return { source: "cloud", data };
  } catch (error) {
    if (localError) throw localError;
    if (method !== "GET" || !target || !shouldFallback(error)) throw error;
    return localRead<T>(target, resource);
  }
}
