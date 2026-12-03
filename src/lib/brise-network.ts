import { networkInterfaces } from "node:os";
import { isIP } from "node:net";

export interface BriseLanNetwork {
  interfaceName: string;
  address: string;
  netmask: string;
  cidr: string;
  broadcast: string;
  prefix: number;
}

export function parseIPv4(value: string): number | null {
  if (isIP(value) !== 4) return null;
  return value.split(".").reduce(
    (acc, part) => ((acc << 8) | Number(part)) >>> 0, 0,
  );
}

function ipv4(number: number): string {
  return [
    (number >>> 24) & 255,
    (number >>> 16) & 255,
    (number >>> 8) & 255,
    number & 255,
  ].join(".");
}

export function privateIPv4(value: string): boolean {
  const ip = parseIPv4(value);
  if (ip === null) return false;
  const a = ip >>> 24;
  const b = (ip >>> 16) & 255;
  return a === 10 || (a === 172 && b >= 16 && b <= 31) ||
    (a === 192 && b === 168);
}

export function containsIPv4(network: BriseLanNetwork, value: string): boolean {
  const ip = parseIPv4(value);
  const base = parseIPv4(network.address);
  const mask = parseIPv4(network.netmask);
  if (ip === null || base === null || mask === null) return false;
  return (ip & mask) === (base & mask);
}

const VIRTUAL_INTERFACE = /vEthernet|docker|WSL|loopback|tailscale|zerotier|virtualbox|vmware/i;

/**
 * Deriva a rede do IP/netmask real do sistema operacional.
 * Não depende de SSID, nome da rede ou valores fixos de .env.local.
 */
export function getActiveBriseNetworks(): BriseLanNetwork[] {
  const found: BriseLanNetwork[] = [];
  for (const [interfaceName, addresses] of Object.entries(networkInterfaces())) {
    if (VIRTUAL_INTERFACE.test(interfaceName)) continue;
    for (const entry of addresses ?? []) {
      if (entry.family !== "IPv4" || entry.internal ||
        !privateIPv4(entry.address)) continue;
      const ip = parseIPv4(entry.address);
      const mask = parseIPv4(entry.netmask);
      if (ip === null || mask === null) continue;
      const prefix = mask.toString(2).replace(/0/g, "").length;
      // /16 a /30: redes LAN usuais, sem broadcast global ou /8 inteiro.
      if (prefix < 16 || prefix > 30 ||
        mask !== ((0xffffffff << (32 - prefix)) >>> 0)) continue;
      const base = (ip & mask) >>> 0;
      const broadcast = (base | (~mask >>> 0)) >>> 0;
      found.push({
        interfaceName,
        address: entry.address,
        netmask: entry.netmask,
        cidr: ipv4(base) + "/" + prefix,
        broadcast: ipv4(broadcast),
        prefix,
      });
    }
  }
  return found.sort((a, b) =>
    a.interfaceName.localeCompare(b.interfaceName) ||
    a.address.localeCompare(b.address));
}

/** Confirma que o IP da resposta pertence à interface que a detectou. */
export function isDiscoveredOnCurrentNetwork(
  targetIp: string,
  sourceIp: string,
): boolean {
  return getActiveBriseNetworks().some((network) =>
    network.address === sourceIp && containsIPv4(network, targetIp));
}
