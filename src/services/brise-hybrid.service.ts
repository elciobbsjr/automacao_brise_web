import "server-only";

import { briseRequest, BriseApiError } from "@/lib/brise-api";
import {
  briseLocalRequest,
  hasLocalDevice,
  listLocalDeviceIdentities,
  type BriseLocalResource,
} from "@/lib/brise-local-api";
import type { DeviceParameters } from "@/types/device-control";

export type BriseTransport = "cloud" | "local";

export interface BriseHybridResult<T> {
  source: BriseTransport;
  data: T;
  /** Indica se uma leitura local confirmou o PUT, quando aplicável. */
  confirmed?: boolean;
}

type ReadableResource = Extract<
  BriseLocalResource,
  "configs" | "variables" | "parameters" | "schedules"
>;

const CLOUD_TIMEOUT_MS = 2_500;

/**
 * Modo de diagnóstico, limitado ao next dev. Nunca prioriza IP privado
 * em produção e exige habilitação explícita + inventário permitido.
 */
function preferLocalRead(): boolean {
  return (
    process.env.NODE_ENV === "development" &&
    process.env.BRISE_LOCAL_FALLBACK_ENABLED === "true" &&
    process.env.BRISE_LOCAL_READ_PREFERRED === "true"
  );
}

function canUseLocal(deviceId: number) {
  return (
    process.env.BRISE_LOCAL_FALLBACK_ENABLED === "true" &&
    hasLocalDevice(deviceId)
  );
}

function shouldFallback(error: unknown) {
  if (error instanceof BriseApiError) {
    // Nunca contornar erro de autorização/validação do Cloud.
    return (
      error.status === 204 ||
      error.status === 408 ||
      error.status === 429 ||
      error.status >= 500
    );
  }
  if (error instanceof Error) {
    return (
      error.name === "TimeoutError" ||
      error.name === "AbortError" ||
      error instanceof TypeError
    );
  }
  return false;
}

/**
 * Reaproveita a API Cloud existente e, somente em falhas transitórias,
 * tenta a API Offline de um dispositivo previamente cadastrado.
 * A lista de equipamentos (/user/devices) NÃO existe na API Offline.
 */
export async function getBriseDeviceData<T>(
  deviceId: number,
  resource: ReadableResource,
): Promise<BriseHybridResult<T>> {
  if (preferLocalRead() && hasLocalDevice(deviceId)) {
    const data = await briseLocalRequest<T>(deviceId, resource);
    return { source: "local", data };
  }

  try {
    const data = await briseRequest<T>(
      `/device/${deviceId}/${resource}`,
      { signal: AbortSignal.timeout(CLOUD_TIMEOUT_MS) },
    );
    return { source: "cloud", data };
  } catch (error) {
    if (!canUseLocal(deviceId) || !shouldFallback(error)) throw error;
    const data = await briseLocalRequest<T>(deviceId, resource);
    return { source: "local", data };
  }
}


interface CloudDevicesResponse {
  devices: Array<{ deviceId: number }>;
}

/**
 * A API Offline não possui /user/devices: recupera-se o inventário
 * autorizado somente quando o Cloud estiver indisponível.
 * Esta lista não substitui o cadastro institucional definitivo.
 */
export async function getBriseDeviceIds(): Promise<number[]> {
  if (preferLocalRead()) {
    const devices = listLocalDeviceIdentities();
    if (devices.length === 0) {
      throw new Error("Inventário local vazio: configure BRISE_LOCAL_DEVICES_JSON.");
    }
    return devices.map(({ deviceId }) => deviceId);
  }

  try {
    const result = await briseRequest<CloudDevicesResponse>(
      "/user/devices",
      { signal: AbortSignal.timeout(CLOUD_TIMEOUT_MS) },
    );
    if (!Array.isArray(result.devices) ||
      result.devices.some(
        (item) => !Number.isSafeInteger(item.deviceId) || item.deviceId <= 0,
      )) {
      throw new Error("A API Brise retornou uma lista de dispositivos inválida.");
    }
    return result.devices.map(({ deviceId }) => deviceId);
  } catch (error) {
    if (
      process.env.BRISE_LOCAL_FALLBACK_ENABLED !== "true" ||
      !shouldFallback(error)
    ) {
      throw error;
    }
    const known = listLocalDeviceIdentities();
    if (known.length === 0) throw error;
    return known.map(({ deviceId }) => deviceId);
  }
}

function parametersMatch(
  current: DeviceParameters,
  expected: DeviceParameters,
): boolean {
  const keys: (keyof DeviceParameters)[] = [
    "modeDevice",
    "modeAC",
    "fanSpeed",
    "setpointCool",
    "setpointHeat",
    "ecoCool",
    "ecoHeat",
  ];
  return keys.every((key) => current[key] === expected[key]);
}

/**
 * Primeiro tenta o Cloud. Se houver falha transitória, lê o estado local
 * antes de repetir o PUT (um timeout não prova que o Cloud falhou em aplicar).
 * Em seguida confirma o estado pela API Offline.
 *
 * O caller deve validar parâmetros e permissão de usuário antes desta função.
 */
export async function updateBriseDeviceParameters(
  deviceId: number,
  next: DeviceParameters,
): Promise<BriseHybridResult<void>> {
  try {
    await briseRequest<void>(
      `/device/${deviceId}/parameters`,
      {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(next),
        signal: AbortSignal.timeout(CLOUD_TIMEOUT_MS),
      },
    );
    return { source: "cloud", data: undefined };
  } catch (error) {
    if (!canUseLocal(deviceId) || !shouldFallback(error)) throw error;
  }

  // Um erro de timeout pode ocorrer após o Cloud já ter aplicado a mudança.
  // Se o dispositivo já tem o estado desejado, não enviamos PUT duplicado.
  const before = await briseLocalRequest<DeviceParameters>(
    deviceId,
    "parameters",
  );

  if (!parametersMatch(before, next)) {
    await briseLocalRequest<void>(deviceId, "parameters", {
      method: "PUT",
      body: JSON.stringify(next),
    });
  }

  const after = await briseLocalRequest<DeviceParameters>(
    deviceId,
    "parameters",
  );
  if (!parametersMatch(after, next)) {
    throw new Error(
      `O comando do Brise ${deviceId} não pôde ser confirmado na rede local.`,
    );
  }

  return { source: "local", data: undefined, confirmed: true };
}
