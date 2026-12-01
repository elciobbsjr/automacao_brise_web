import dgram from "node:dgram";
import { isIP } from "node:net";

function isPrivateIPv4(ip: string): boolean {
  if (isIP(ip) !== 4) return false;
  const [a, b] = ip.split(".").map(Number);
  return a === 10 || (a === 172 && b >= 16 && b <= 31) ||
    (a === 192 && b === 168);
}

export interface DiscoveredBrise {
  deviceId: number;
  ip: string;
  mac: string;
  model: string;
  name: string;
  firmware: string;
  ssid: string;
  rssi: number | null;
}

interface DiscoverOptions {
  /** Broadcast da sub-rede, p.ex. 10.11.167.255 (rede /23). */
  broadcastAddress?: string;
  timeoutMs?: number;
}

function isValidMac(value: string): boolean {
  return /^([0-9a-f]{2}:){5}[0-9a-f]{2}$/i.test(value);
}

/**
 * Descoberta Brise: broadcast UDP "_brise?" na porta 65535.
 * Respostas são anúncios NÃO autenticados: servem para inventário e
 * diagnóstico, nunca para autorização automática de comandos.
 *
 * Executar apenas no Node.js localizado na rede dos dispositivos.
 */
export function discoverBrises(
  options: DiscoverOptions = {},
): Promise<DiscoveredBrise[]> {
  const broadcastAddress =
    options.broadcastAddress ?? process.env.BRISE_DISCOVERY_BROADCAST;

  if (!broadcastAddress || !isPrivateIPv4(broadcastAddress)) {
    return Promise.reject(
      new Error("Configure BRISE_DISCOVERY_BROADCAST com o broadcast da LAN."),
    );
  }

  const timeoutMs = Math.min(
    10_000,
    Math.max(500, options.timeoutMs ?? 2_500),
  );

  return new Promise((resolve, reject) => {
    const socket = dgram.createSocket("udp4");
    const found = new Map<number, DiscoveredBrise>();
    let timer: ReturnType<typeof setTimeout> | undefined;
    let completed = false;

    function finish(error?: Error) {
      if (completed) return;
      completed = true;
      if (timer) clearTimeout(timer);
      socket.removeAllListeners();
      socket.close();
      if (error) reject(error);
      else resolve([...found.values()].sort((a, b) => a.deviceId - b.deviceId));
    }

    socket.on("message", (buffer, remote) => {
      if (!isPrivateIPv4(remote.address)) return;

      let value: unknown;
      try {
        value = JSON.parse(buffer.toString("utf8"));
      } catch {
        return;
      }

      if (typeof value !== "object" || value === null || Array.isArray(value)) {
        return;
      }
      const data = value as Record<string, unknown>;
      if (
        (typeof data.NS !== "string" && typeof data.NS !== "number") ||
        !/^\d+$/.test(String(data.NS)) ||
        !Number.isSafeInteger(Number(data.NS)) ||
        Number(data.NS) <= 0 ||
        typeof data.MAC !== "string" ||
        !isValidMac(data.MAC) ||
        (data.IP !== undefined && data.IP !== remote.address)
      ) {
        return;
      }

      if (found.size >= 250) return;
      const deviceId = Number(data.NS);
      found.set(deviceId, {
        deviceId,
        ip: remote.address,
        mac: data.MAC.toUpperCase(),
        model: typeof data.MOD === "string" ? data.MOD : "",
        name: typeof data.NOME === "string" ? data.NOME : "",
        firmware: typeof data.VF === "string" ? data.VF : "",
        ssid: typeof data.SSID === "string" ? data.SSID : "",
        rssi: Number.isFinite(Number(data.RSSI)) &&
          data.RSSI !== undefined && data.RSSI !== null
          ? Number(data.RSSI)
          : null,
      });
    });

    socket.once("error", (error) => finish(error));
    socket.bind(0, "0.0.0.0", () => {
      if (completed) return;
      try {
        socket.setBroadcast(true);
      } catch (error) {
        finish(error instanceof Error ? error : new Error("Falha no UDP."));
        return;
      }

      socket.send(
        Buffer.from("_brise?", "ascii"),
        65535,
        broadcastAddress,
        (error) => {
          if (error) finish(error);
        },
      );
      timer = setTimeout(() => finish(), timeoutMs);
    });
  });
}
