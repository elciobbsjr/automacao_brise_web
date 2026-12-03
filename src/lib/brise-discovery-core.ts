import dgram from "node:dgram";
import {
  getActiveBriseNetworks,
  containsIPv4,
  privateIPv4,
  type BriseLanNetwork,
} from "./brise-network";

export interface DiscoveredBrise {
  deviceId: number;
  ip: string;
  mac: string;
  model: string;
  name: string;
  firmware: string;
  ssid: string;
  rssi: number | null;
  observedViaIp: string;
  networkCidr: string;
}
interface DiscoverOptions {
  timeoutMs?: number;
}

function validMac(value: string): boolean {
  return /^([0-9a-f]{2}:){5}[0-9a-f]{2}$/i.test(value);
}

async function scanNetwork(
  network: BriseLanNetwork,
  timeoutMs: number,
): Promise<DiscoveredBrise[]> {
  return new Promise((resolve, reject) => {
    const socket = dgram.createSocket("udp4");
    const found = new Map<number, DiscoveredBrise>();
    let timer: ReturnType<typeof setTimeout> | undefined;
    let finished = false;

    function finish(error?: Error) {
      if (finished) return;
      finished = true;
      if (timer) clearTimeout(timer);
      socket.removeAllListeners();
      socket.close();
      if (error) reject(error);
      else resolve([...found.values()]);
    }

    socket.on("message", (buffer, remote) => {
      if (!privateIPv4(remote.address) ||
        !containsIPv4(network, remote.address)) return;
      let payload: unknown;
      try { payload = JSON.parse(buffer.toString("utf8")); }
      catch { return; }
      if (!payload || typeof payload !== "object" || Array.isArray(payload)) return;
      const response = payload as Record<string, unknown>;
      const deviceId = Number(response.NS);
      if (!Number.isSafeInteger(deviceId) || deviceId <= 0 ||
        typeof response.MAC !== "string" || !validMac(response.MAC) ||
        (response.IP !== undefined && response.IP !== remote.address) ||
        found.size >= 250) return;
      found.set(deviceId, {
        deviceId,
        ip: remote.address,
        mac: response.MAC.toUpperCase(),
        model: typeof response.MOD === "string" ? response.MOD : "",
        name: typeof response.NOME === "string" ? response.NOME : "",
        firmware: typeof response.VF === "string" ? response.VF : "",
        ssid: typeof response.SSID === "string" ? response.SSID : "",
        rssi: response.RSSI == null || !Number.isFinite(Number(response.RSSI))
          ? null : Number(response.RSSI),
        observedViaIp: network.address,
        networkCidr: network.cidr,
      });
    });
    socket.once("error", (error) => finish(error));
    // Vincula UDP a cada interface para não depender da rota padrão de internet.
    socket.bind(0, network.address, () => {
      if (finished) return;
      try { socket.setBroadcast(true); }
      catch (error) {
        finish(error instanceof Error ? error : new Error("Falha UDP."));
        return;
      }
      socket.send(Buffer.from("_brise?", "ascii"), 65535,
        network.broadcast, (error) => {
          if (error) finish(error);
        });
      timer = setTimeout(() => finish(), timeoutMs);
    });
  });
}

/**
 * Pesquisa todas as LANs privadas físicas ativas, automaticamente.
 * Quando muda de Wi-Fi, o próximo scan muda o broadcast sem reiniciar.
 * As respostas são anúncios de descoberta, não autorização de escrita.
 */
export async function discoverBrises(
  options: DiscoverOptions = {},
): Promise<DiscoveredBrise[]> {
  const interfaces = getActiveBriseNetworks();
  const timeoutMs = Math.min(10000, Math.max(500, options.timeoutMs ?? 2500));
  if (!interfaces.length) return [];

  const results = await Promise.allSettled(
    interfaces.map((network) => scanNetwork(network, timeoutMs)),
  );
  const devices = new Map<number, DiscoveredBrise>();
  const errors: string[] = [];
  for (let i = 0; i < results.length; i++) {
    const result = results[i];
    if (result.status === "rejected") {
      errors.push(interfaces[i].interfaceName + ": " +
        (result.reason instanceof Error ? result.reason.message : "falha UDP"));
      continue;
    }
    for (const device of result.value) devices.set(device.deviceId, device);
  }
  if (errors.length) {
    console.warn("[brise-udp] Alguns adaptadores falharam:", errors.join(" | "));
  }
  if (results.every((item) => item.status === "rejected")) {
    throw new Error("Não foi possível utilizar nenhuma interface LAN para descoberta.");
  }
  return [...devices.values()].sort((a, b) => a.deviceId - b.deviceId);
}
