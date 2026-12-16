// What the egress proxy lets through (ADR-0003): HTTPS to a short list of
// package registries, named exactly, and nothing else. Pure code, so every
// rule can be tested without a network.
import { BlockList, isIP } from "node:net";

/** The registries the install sandbox may reach unless the host config says otherwise. */
export const DEFAULT_REGISTRIES: readonly string[] = [
  "registry.npmjs.org",
  "pypi.org",
  "files.pythonhosted.org",
  "repo.maven.apache.org",
  "proxy.golang.org",
  "api.nuget.org",
];

/** Where a CONNECT request wants to go. */
export interface Destination {
  readonly host: string;
  readonly port: number;
}

/** "host:port" with a DNS name (letters, digits, "-" and "."); IPv6 literals ("[::1]:443") never match. */
const TARGET = /^([A-Za-z0-9.-]{1,253}):([0-9]{1,5})$/;

/**
 * Reads the target of a CONNECT request ("host:port"), with the host in
 * lower case and without a trailing dot, so "Registry.NPMJS.org.:443" and
 * "registry.npmjs.org:443" are the same destination. Undefined when it is
 * not a host and port.
 */
export function parseConnectTarget(target: string): Destination | undefined {
  const match = TARGET.exec(target);
  if (match === null) {
    return undefined;
  }
  const [, rawHost = "", rawPort = ""] = match;
  const host = rawHost.toLowerCase().replace(/\.$/, "");
  const port = Number(rawPort);
  if (host === "" || port < 1 || port > 65_535) {
    return undefined;
  }
  return { host, port };
}

/** Only HTTPS: registries are reached over TLS, which also hides nothing from the allowlist. */
const HTTPS_PORT = 443;

/**
 * Whether the proxy may open a tunnel to `destination`: port 443, a name
 * (never an IP address), and exactly one of the names in `allowlist`.
 * Subdomains are not included: "evil.registry.npmjs.org" is not on the list.
 */
export function isAllowedDestination(destination: Destination, allowlist: readonly string[]): boolean {
  if (destination.port !== HTTPS_PORT || isIP(destination.host) !== 0) {
    return false;
  }
  return allowlist.some((allowed) => allowed.toLowerCase().replace(/\.$/, "") === destination.host);
}

/**
 * Addresses that are not on the public internet: this machine, private and
 * shared networks, link-local (including cloud metadata services at
 * 169.254.169.254), multicast and reserved ranges, in IPv4 and IPv6.
 */
const NOT_PUBLIC = new BlockList();
for (const [network, prefix] of [
  ["0.0.0.0", 8],
  ["10.0.0.0", 8],
  ["100.64.0.0", 10],
  ["127.0.0.0", 8],
  ["169.254.0.0", 16],
  ["172.16.0.0", 12],
  ["192.0.0.0", 24],
  ["192.0.2.0", 24],
  ["192.168.0.0", 16],
  ["198.18.0.0", 15],
  ["198.51.100.0", 24],
  ["203.0.113.0", 24],
  ["224.0.0.0", 4],
  ["240.0.0.0", 4],
] as const) {
  NOT_PUBLIC.addSubnet(network, prefix, "ipv4");
}
for (const [network, prefix] of [
  ["::", 128],
  ["::1", 128],
  ["64:ff9b::", 96],
  ["100::", 64],
  ["2001:db8::", 32],
  ["fc00::", 7],
  ["fe80::", 10],
  ["ff00::", 8],
] as const) {
  NOT_PUBLIC.addSubnet(network, prefix, "ipv6");
}

/**
 * Whether `address` (an IP address a registry's name resolved to) is on the
 * public internet. A name on the allowlist must never lead into this machine
 * or its networks, whatever its DNS says.
 */
export function isPublicAddress(address: string): boolean {
  const family = isIP(address);
  if (family === 0) {
    return false;
  }
  return !NOT_PUBLIC.check(address, family === 4 ? "ipv4" : "ipv6");
}
