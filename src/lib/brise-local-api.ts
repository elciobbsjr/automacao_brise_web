import "server-only";

import { isIP } from "node:net";
import { isDiscoveredOnCurrentNetwork } from "@/lib/brise-network";

/**
 * API Offline Brise Lite-R (firmware AirSense 1.11.034).
 * Confirmada na rede local em /api/v2/device/*, com HTTP Basic.
 *
 * Este cliente funciona somente no servidor Next.js que alcance a LAN.
 * Nunca importe este módulo em Client Components.
 */
export type BriseLocalResource =
  | "configs"
  | "variables"
  | "parameters"
  | "schedules"
  | `schedules/${number}`;

interface RawLocalDevice {
  deviceId: number;
  ip: string;
  mac: string;
  username?: string;
  passwordEnv?: string;
}

export interface LocalDeviceIdentity {
  deviceId: number;
  ip: string;
  mac: string;
  /** Interface que recebeu o anúncio, quando resolvido dinamicamente. */
  observedViaIp?: string;
}

export class BriseLocalApiError extends Error {
  constructor(
    message: string,
    public readonly status?: number,
  ) {
    super(message);
    this.name = "BriseLocalApiError";
  }
}

export function isPrivateIPv4(ip: string): boolean {
  if (isIP(ip) !== 4) return false;
  const [a, b] = ip.split(".").map(Number);
  return (
    a === 10 ||
    (a === 172 && b >= 16 && b <= 31) ||
    (a === 192 && b === 168)
  );
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isValidMac(mac: string): boolean {
  return /^([0-9a-f]{2}:){5}[0-9a-f]{2}$/i.test(mac);
}

/**
 * Inventário definido exclusivamente em variáveis do servidor.
 * O IP nunca é recebido de uma rota pública, evitando proxy HTTP arbitrário.
 */
function readInventory(): RawLocalDevice[] {
  const raw = process.env.BRISE_LOCAL_DEVICES_JSON;
  if (!raw) return [];

  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    throw new BriseLocalApiError(
      "BRISE_LOCAL_DEVICES_JSON não contém um JSON válido.",
    );
  }

  if (!Array.isArray(parsed)) {
    throw new BriseLocalApiError(
      "BRISE_LOCAL_DEVICES_JSON deve ser uma lista de dispositivos.",
    );
  }

  const ids = new Set<number>();
  const devices: RawLocalDevice[] = [];
  for (const item of parsed) {
    if (
      !isRecord(item) ||
      !Number.isSafeInteger(item.deviceId) ||
      Number(item.deviceId) <= 0 ||
      typeof item.ip !== "string" ||
      !isPrivateIPv4(item.ip) ||
      typeof item.mac !== "string" ||
      !isValidMac(item.mac) ||
      (item.username !== undefined && typeof item.username !== "string") ||
      (item.passwordEnv !== undefined &&
        (typeof item.passwordEnv !== "string" ||
          !/^[A-Z][A-Z0-9_]*$/.test(item.passwordEnv)))
    ) {
      throw new BriseLocalApiError(
        "O inventário local possui dispositivo/IP/MAC inválido.",
      );
    }

    const deviceId = Number(item.deviceId);
    if (ids.has(deviceId)) {
      throw new BriseLocalApiError(
        "Há números de série duplicados no inventário local.",
      );
    }
    ids.add(deviceId);
    devices.push({
      deviceId,
      ip: item.ip,
      mac: item.mac.toUpperCase(),
      username: item.username as string | undefined,
      passwordEnv: item.passwordEnv as string | undefined,
    });
  }
  return devices;
}

export function listLocalDeviceIdentities(): LocalDeviceIdentity[] {
  return readInventory().map(({ deviceId, ip, mac }) => ({
    deviceId,
    ip,
    mac,
  }));
}

export function hasLocalDevice(deviceId: number): boolean {
  return readInventory().some((device) => device.deviceId === deviceId);
}

function getLocalCredentials(deviceId: number) {
  const device = readInventory().find((item) => item.deviceId === deviceId);
  if (!device) {
    throw new BriseLocalApiError(
      `Dispositivo ${deviceId} não cadastrado no inventário local.`,
    );
  }

  const username = device.username ?? process.env.BRISE_LOCAL_USERNAME;
  const password = process.env[
    device.passwordEnv ?? "BRISE_LOCAL_PASSWORD"
  ];

  if (!username || !password) {
    throw new BriseLocalApiError(
      "Credenciais locais não configuradas no servidor.",
    );
  }

  return { ip: device.ip, username, password };
}

function isAllowedResource(resource: string): boolean {
  return (
    ["configs", "variables", "parameters", "schedules"].includes(resource) ||
    /^schedules\/[1-9]\d{0,9}$/.test(resource)
  );
}

/**
 * Endpoint local: http://IP:80/api/v2/device/{resource}
 * A resposta do firmware pode anunciar text/html e application/json juntos;
 * fazemos parse do corpo, sem depender do Content-Type.
 */
export async function briseLocalRequest<T>(
  deviceId: number,
  resource: BriseLocalResource,
  options: RequestInit = {},
  dynamicTarget?: LocalDeviceIdentity,
): Promise<T> {
  if (!Number.isSafeInteger(deviceId) || deviceId <= 0) {
    throw new BriseLocalApiError("Número de série inválido.");
  }
  if (!isAllowedResource(resource)) {
    throw new BriseLocalApiError("Recurso da API Offline inválido.");
  }

  // O destino dinâmico só pode vir do resolvedor server-only (Cloud + PostgreSQL
  // + faixa de IP permitida), nunca de parâmetros de uma requisição do usuário.
  const staticCredentials = dynamicTarget ? null : getLocalCredentials(deviceId);
  if (dynamicTarget && (
    dynamicTarget.deviceId !== deviceId ||
    !isPrivateIPv4(dynamicTarget.ip) ||
    !isValidMac(dynamicTarget.mac) ||
    !dynamicTarget.observedViaIp ||
    !isDiscoveredOnCurrentNetwork(
      dynamicTarget.ip, dynamicTarget.observedViaIp)
  )) {
    throw new BriseLocalApiError("Identidade do destino local inválida.");
  }
  const ip = dynamicTarget?.ip ?? staticCredentials?.ip;
  const username = staticCredentials?.username ?? process.env.BRISE_LOCAL_USERNAME;
  const password = staticCredentials?.password ?? process.env.BRISE_LOCAL_PASSWORD;
  if (!ip || !username || !password) {
    throw new BriseLocalApiError("Credenciais locais não configuradas.");
  }
  const headers = new Headers(options.headers);
  headers.set(
    "Authorization",
    `Basic ${Buffer.from(`${username}:${password}`, "utf8").toString("base64")}`,
  );
  headers.set("Accept", "application/json");
  if (options.body) headers.set("Content-Type", "application/json");

  let response: Response;
  try {
    response = await fetch(`http://${ip}:80/api/v2/device/${resource}`, {
      ...options,
      headers,
      cache: "no-store",
      redirect: "error",
      signal: options.signal ?? AbortSignal.timeout(3_000),
    });
  } catch {
    // Não incluir credenciais nem Authorization em mensagens de erro.
    throw new BriseLocalApiError(
      `Não foi possível alcançar o Brise ${deviceId} na rede local.`,
    );
  }

  if (!response.ok) {
    throw new BriseLocalApiError(
      `API Offline do Brise ${deviceId} retornou HTTP ${response.status}.`,
      response.status,
    );
  }

  // 202/204 indicam aceitação, normalmente sem corpo JSON.
  if (response.status === 202 || response.status === 204) {
    return undefined as T;
  }
  const text = await response.text();
  if (!text.trim()) return undefined as T;
  try {
    return JSON.parse(text) as T;
  } catch {
    throw new BriseLocalApiError(
      `Resposta JSON inválida do Brise ${deviceId}.`,
      502,
    );
  }
}
