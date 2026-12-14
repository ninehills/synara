import { execFile } from "node:child_process";
import os from "node:os";
import { promisify } from "node:util";

import type {
  AuthNetworkEndpoint,
  AuthNetworkEndpointTransport,
  AuthNetworkEndpointsResult,
} from "@synara/contracts";

import type { ServerConfigShape } from "./config";
import { isLoopbackHost, isWildcardHost } from "./startupAccess";

const execFileAsync = promisify(execFile);
const TAILSCALE_TIMEOUT_MS = 1_500;

export interface TailscaleStatusInfo {
  readonly dnsName?: string | undefined;
  readonly ip?: string | undefined;
}

export interface DiscoverLanEndpointsOptions {
  readonly config: Pick<ServerConfigShape, "host" | "port" | "publicUrl" | "tls">;
  readonly interfaces?: NodeJS.Dict<os.NetworkInterfaceInfo[]>;
  readonly hostname?: string;
  readonly resolveTailscale?: (
    port: number,
    secure: boolean,
  ) => Promise<AuthNetworkEndpoint | null>;
}

function formatEndpointUrl(scheme: "http" | "https", host: string, port: number): string {
  const formattedHost = host.includes(":") && !host.startsWith("[") ? `[${host}]` : host;
  const isDefaultPort = (scheme === "https" && port === 443) || (scheme === "http" && port === 80);
  return isDefaultPort ? `${scheme}://${formattedHost}` : `${scheme}://${formattedHost}:${port}`;
}

function isLinkLocalIpv4(address: string): boolean {
  return address.startsWith("169.254.");
}

function isTailscaleIpv4(address: string): boolean {
  const parts = address.split(".").map(Number);
  return parts.length === 4 && parts[0] === 100 && parts[1]! >= 64 && parts[1]! <= 127;
}

function isPrivateLanIpv4(address: string): boolean {
  const parts = address.split(".").map(Number);
  if (parts.length !== 4) return false;
  if (parts[0] === 10) return true;
  if (parts[0] === 192 && parts[1] === 168) return true;
  return parts[0] === 172 && parts[1]! >= 16 && parts[1]! <= 31;
}

function normalizeMdnsHostname(rawHostname: string): string | null {
  const trimmed = rawHostname.trim().replace(/\.+$/, "");
  if (!trimmed) return null;
  const base = trimmed.toLowerCase().endsWith(".local") ? trimmed.slice(0, -6) : trimmed;
  if (!base || base.toLowerCase() === "localhost" || !/^[a-zA-Z0-9-]+$/.test(base)) {
    return null;
  }
  return `${base}.local`;
}

export async function resolveTailscaleEndpoint(
  port: number,
  secure = false,
): Promise<AuthNetworkEndpoint | null> {
  try {
    const { stdout } = await execFileAsync("tailscale", ["status", "--json"], {
      timeout: TAILSCALE_TIMEOUT_MS,
      maxBuffer: 512 * 1024,
    });
    const parsed = JSON.parse(stdout) as {
      readonly BackendState?: unknown;
      readonly Self?: {
        readonly DNSName?: unknown;
        readonly TailscaleIPs?: unknown;
      };
    };
    if (parsed.BackendState && parsed.BackendState !== "Running") {
      return null;
    }
    const rawDnsName =
      typeof parsed.Self?.DNSName === "string"
        ? parsed.Self.DNSName.trim().replace(/\.+$/, "")
        : "";
    const ips = Array.isArray(parsed.Self?.TailscaleIPs)
      ? parsed.Self.TailscaleIPs.filter((value): value is string => typeof value === "string")
      : [];
    const ipv4 = ips.find((value) => !value.includes(":"));
    const host = rawDnsName || ipv4;
    if (!host) return null;
    const scheme = secure ? "https" : "http";
    return {
      label: rawDnsName ? `Tailscale (${rawDnsName})` : `Tailscale (${host})`,
      url: formatEndpointUrl(scheme, host, port),
      host,
      port,
      transport: "tailscale",
      secure,
      recommended: false,
    };
  } catch {
    return null;
  }
}

export async function discoverLanEndpoints(
  options: DiscoverLanEndpointsOptions,
): Promise<AuthNetworkEndpointsResult> {
  const listeningHost = options.config.host?.trim() || "127.0.0.1";
  const listeningPort = options.config.port;
  const secure = options.config.tls !== undefined;
  const scheme = secure ? "https" : "http";
  const remoteReachable = !isLoopbackHost(listeningHost) || Boolean(options.config.publicUrl);

  const candidates: Array<Omit<AuthNetworkEndpoint, "recommended">> = [];
  const seenUrls = new Set<string>();
  const pushCandidate = (endpoint: Omit<AuthNetworkEndpoint, "recommended">) => {
    if (seenUrls.has(endpoint.url)) return;
    seenUrls.add(endpoint.url);
    candidates.push(endpoint);
  };

  if (options.config.publicUrl) {
    const publicPort = options.config.publicUrl.port
      ? Number(options.config.publicUrl.port)
      : options.config.publicUrl.protocol === "https:"
        ? 443
        : 80;
    pushCandidate({
      label: "Public HTTPS",
      url: options.config.publicUrl.origin,
      host: options.config.publicUrl.hostname,
      port: publicPort,
      transport: "public",
      secure: options.config.publicUrl.protocol === "https:",
    });
  }

  if (!isLoopbackHost(listeningHost)) {
    const tailscaleResolver = options.resolveTailscale ?? resolveTailscaleEndpoint;
    const tailscaleEndpoint = await tailscaleResolver(listeningPort, secure).catch(() => null);
    if (tailscaleEndpoint) {
      pushCandidate({
        label: tailscaleEndpoint.label,
        url: tailscaleEndpoint.url,
        host: tailscaleEndpoint.host,
        port: tailscaleEndpoint.port,
        transport: "tailscale",
        secure: tailscaleEndpoint.secure,
      });
    }

    if (isWildcardHost(listeningHost)) {
      const interfaces = options.interfaces ?? os.networkInterfaces();
      const ipv4Entries: Array<{ readonly iface: string; readonly address: string }> = [];
      for (const [iface, infos] of Object.entries(interfaces)) {
        for (const info of infos ?? []) {
          if (info.family !== "IPv4" || info.internal || isLinkLocalIpv4(info.address)) {
            continue;
          }
          ipv4Entries.push({ iface, address: info.address });
        }
      }
      ipv4Entries.sort((left, right) => {
        const leftPrivate = isPrivateLanIpv4(left.address) ? 0 : 1;
        const rightPrivate = isPrivateLanIpv4(right.address) ? 0 : 1;
        if (leftPrivate !== rightPrivate) return leftPrivate - rightPrivate;
        return left.address.localeCompare(right.address);
      });
      for (const entry of ipv4Entries) {
        const transport: AuthNetworkEndpointTransport = isTailscaleIpv4(entry.address)
          ? "tailscale"
          : "lan";
        pushCandidate({
          label: transport === "tailscale" ? `Tailscale (${entry.iface})` : `LAN (${entry.iface})`,
          url: formatEndpointUrl(scheme, entry.address, listeningPort),
          host: entry.address,
          port: listeningPort,
          transport,
          secure,
        });
      }
    } else {
      const transport: AuthNetworkEndpointTransport = isTailscaleIpv4(listeningHost)
        ? "tailscale"
        : "lan";
      pushCandidate({
        label: transport === "tailscale" ? "Tailscale" : "LAN",
        url: formatEndpointUrl(scheme, listeningHost, listeningPort),
        host: listeningHost,
        port: listeningPort,
        transport,
        secure,
      });
    }

    const mdnsHost = normalizeMdnsHostname(options.hostname ?? os.hostname());
    if (mdnsHost && isWildcardHost(listeningHost)) {
      pushCandidate({
        label: `Local mDNS (${mdnsHost})`,
        url: formatEndpointUrl(scheme, mdnsHost, listeningPort),
        host: mdnsHost,
        port: listeningPort,
        transport: "mdns",
        secure,
      });
    }
  }

  if (candidates.length === 0) {
    const loopbackHost = isLoopbackHost(listeningHost) ? listeningHost : "127.0.0.1";
    pushCandidate({
      label: "Loopback",
      url: formatEndpointUrl(scheme, loopbackHost, listeningPort),
      host: loopbackHost,
      port: listeningPort,
      transport: "loopback",
      secure,
    });
  }

  const priorityOrder: readonly AuthNetworkEndpointTransport[] = [
    "public",
    "tailscale",
    "lan",
    "mdns",
    "loopback",
  ];
  let recommendedIndex = 0;
  for (const preferred of priorityOrder) {
    const foundIndex = candidates.findIndex((item) => item.transport === preferred);
    if (foundIndex >= 0) {
      recommendedIndex = foundIndex;
      break;
    }
  }

  return {
    listeningHost,
    listeningPort,
    remoteReachable,
    endpoints: candidates.map((item, index) => ({
      ...item,
      recommended: index === recommendedIndex,
    })),
  };
}
