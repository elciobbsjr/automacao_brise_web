import "server-only";

import { cacheCloudIdentity } from "@/lib/brise-cloud-catalog";

import { addLocalDiscoveryToDashboard } from "@/services/brise-dashboard-lan-discovery.service";

import {
  getBriseDeviceData,
  getBriseDeviceIds,
  type BriseTransport,
} from "@/services/brise-hybrid.service";

import type {
  DashboardResponse,
} from "@/types/dashboard";

type RequestResult =
  | {
      success: true;
      data: Record<string, unknown>;
      source: BriseTransport;
    }
  | {
      success: false;
      error: string;
    };

interface CachedConfigResult {
  result: RequestResult;
  fromCache: boolean;
}

interface ConfigCacheEntry {
  data: Record<string, unknown>;
  expiresAt: number;
}

/*
 * Mantemos a concorrência já validada.
 *
 * Não vamos aumentar esse valor agora,
 * pois o limite ajuda a evitar sobrecarga
 * na API Brise.
 */
const CONCURRENCY_LIMIT = 4;

/*
 * Distribui o início das consultas dentro de cada lote
 * e cria uma pequena pausa entre os lotes. Assim evitamos
 * disparar todas as chamadas à API no mesmo instante.
 */
const DEVICE_START_STAGGER_MS = 50;
const DEVICE_BATCH_DELAY_MS = 100;

/*
 * Configurações do equipamento mudam
 * com pouca frequência.
 *
 * Durante 5 minutos reaproveitamos
 * configurações já consultadas.
 */
const CONFIG_CACHE_TTL =
  5 * 60_000;

/*
 * Cache em memória das configurações.
 *
 * A chave é o número do dispositivo.
 */
const configCache =
  new Map<
    number,
    ConfigCacheEntry
  >();

/*
 * Consulta genérica protegida.
 */
async function safelyRequest(
  deviceId: number,
  resource: "configs" | "variables" | "parameters",
): Promise<RequestResult> {
  try {
    const { data, source } =
      await getBriseDeviceData<Record<string, unknown>>(
        deviceId,
        resource,
      );

    return {
      success: true,
      data,
      source,
    };
  } catch (error) {
    return {
      success: false,

      error:
        error instanceof Error
          ? error.message
          : "Erro desconhecido ao consultar a API Brise.",
    };
  }
}

/*
 * Remove informações que não devem
 * chegar ao dashboard.
 */
function sanitizeConfig(
  config: Record<
    string,
    unknown
  >,
): Record<string, unknown> {
  const {
    USRID,
    USRPASS,
    ...safeConfig
  } = config;

  void USRID;
  void USRPASS;

  return safeConfig;
}

/*
 * Faz uma consulta real à API Brise
 * e atualiza o cache do equipamento.
 */
async function fetchDeviceConfig(
  deviceId: number,
): Promise<RequestResult> {
  const config =
    await safelyRequest(
      deviceId,
      "configs",
    );

  if (!config.success) {
    return config;
  }

  const safeConfig =
    sanitizeConfig(
      config.data,
    );

  if (config.source === "cloud") {
    // Salva nome/modelo oficiais para resolver os Brises quando o
    // Cloud estiver indisponível (somente no PostgreSQL do protótipo).
    try {
      await cacheCloudIdentity(deviceId, safeConfig);
    } catch (error) {
      console.warn("[brise-cloud-catalog] Falha ao armazenar identidade:", error);
    }
  }

  configCache.set(
    deviceId,
    {
      data: safeConfig,

      expiresAt:
        Date.now() +
        CONFIG_CACHE_TTL,
    },
  );

  return {
    success: true,
    data: safeConfig,
    source: config.source,
  };
}

/*
 * Retorna a configuração do cache
 * enquanto ela ainda for válida.
 *
 * Caso contrário, consulta novamente
 * a API Brise.
 */
async function getDeviceConfig(
  deviceId: number,
): Promise<CachedConfigResult> {
  const cached =
    configCache.get(
      deviceId,
    );

  if (
    cached &&
    cached.expiresAt >
      Date.now()
  ) {
    return {
      result: {
        success: true,
        data: cached.data,
        source: "cloud", // Origem do cache não é usada para indicar conexão atual.
      },

      fromCache: true,
    };
  }

  /*
   * Remove entradas expiradas.
   */
  if (cached) {
    configCache.delete(
      deviceId,
    );
  }

  const result =
    await fetchDeviceConfig(
      deviceId,
    );

  return {
    result,
    fromCache: false,
  };
}

/*
 * Obtém os dados necessários para
 * montar um equipamento no dashboard.
 */
async function getDeviceDetails(
  deviceId: number,
) {
  const [
    initialConfigResult,
    variables,
    parameters,
  ] = await Promise.all([
    getDeviceConfig(
      deviceId,
    ),

    safelyRequest(
      deviceId,
      "variables",
    ),

    safelyRequest(
      deviceId,
      "parameters",
    ),
  ]);

  let configResult = initialConfigResult;

  /*
   * Caso variables e parameters falhem
   * simultaneamente, precisamos tomar
   * cuidado com uma configuração que
   * tenha vindo do cache.
   *
   * Uma configuração antiga não deve,
   * sozinha, fazer um equipamento
   * parecer online.
   *
   * Portanto, nesse caso fazemos uma
   * consulta real de /configs para
   * confirmar se ainda há comunicação.
   */
  if (
    !variables.success &&
    !parameters.success &&
    configResult.fromCache
  ) {
    configResult = {
      result:
        await fetchDeviceConfig(
          deviceId,
        ),

      fromCache: false,
    };
  }

  const config =
    configResult.result;

  const liveSource =
    variables.success
      ? variables.source
      : parameters.success
        ? parameters.source
        : config.success && !configResult.fromCache
          ? config.source
          : null;

  return {
    deviceId,
    connectionSource: liveSource,
    lastSuccessfulAt: liveSource ? new Date().toISOString() : null,

    /*
     * Mantém a mesma ideia existente:
     * basta um dos endpoints responder
     * para considerarmos comunicação
     * com o equipamento.
     *
     * A diferença é que um config
     * simplesmente recuperado do cache
     * não é usado cegamente para isso.
     */
    online:
      config.success ||
      variables.success ||
      parameters.success,

    config:
      config.success
        ? config.data
        : null,

    variables:
      variables.success
        ? variables.data
        : null,

    parameters:
      parameters.success
        ? parameters.data
        : null,

    errors: {
      config:
        config.success
          ? null
          : config.error,

      variables:
        variables.success
          ? null
          : variables.error,

      parameters:
        parameters.success
          ? null
          : parameters.error,
    },
  };
}

async function processWithConcurrencyLimit<
  T,
  R,
>(
  items: T[],
  limit: number,
  worker: (
    item: T,
  ) => Promise<R>,
): Promise<R[]> {
  const results: R[] = [];

  for (
    let offset = 0;
    offset < items.length;
    offset += limit
  ) {
    const batch = items.slice(
      offset,
      offset + limit,
    );

    const batchResults = await Promise.all(
      batch.map(async (item, index) => {
        if (index > 0) {
          await wait(
            index * DEVICE_START_STAGGER_MS,
          );
        }

        return worker(item);
      }),
    );

    results.push(...batchResults);

    if (offset + limit < items.length) {
      await wait(DEVICE_BATCH_DELAY_MS);
    }
  }

  return results;
}

function wait(milliseconds: number) {
  return new Promise<void>((resolve) => {
    setTimeout(resolve, milliseconds);
  });
}

export async function getDashboard(
  options: { includeLocalDiscovery?: boolean } = {},
): Promise<DashboardResponse> {
  const deviceIds = await getBriseDeviceIds();

  const devices =
    await processWithConcurrencyLimit(
      deviceIds,
      CONCURRENCY_LIMIT,
      (deviceId) => getDeviceDetails(deviceId),
    );

  // Somente administradores no ambiente local recebem dados de descoberta.
  // A lista Cloud e a lógica de online/offline permanecem inalteradas.
  const annotatedDevices = options.includeLocalDiscovery
    ? await addLocalDiscoveryToDashboard(devices)
    : devices;

  const online =
    annotatedDevices.filter(
      (device) =>
        device.online,
    ).length;

  const offline =
    annotatedDevices.length -
    online;

  return {
    total:
      annotatedDevices.length,

    online,

    offline,

    devices: annotatedDevices,
  };
}