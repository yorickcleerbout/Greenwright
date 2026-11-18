// The egress proxy (Section 3.1, ADR-0003): an HTTP proxy that only opens
// CONNECT tunnels to allowed registries over HTTPS. It never sees inside the
// tunnel (TLS goes end to end), so it decides on the name and port alone,
// and checks where the name resolves before connecting.
import { lookup as dnsLookup } from "node:dns/promises";
import { createServer, type Server } from "node:http";
import { connect as netConnect, type Socket } from "node:net";
import { isAllowedDestination, isPublicAddress, parseConnectTarget } from "./egress-policy.js";

/** One decision of the proxy, for its log. */
export interface EgressDecision {
  readonly target: string;
  readonly allowed: boolean;
  readonly reason: string;
}

/** What the proxy needs; everything but the allowlist has a real default (tests pass fakes). */
export interface EgressProxyOptions {
  readonly allowlist: readonly string[];
  /** All IP addresses a name resolves to. */
  readonly lookup?: (host: string) => Promise<readonly string[]>;
  /** Opens a TCP connection to an address and port. */
  readonly connect?: (address: string, port: number) => Socket;
  readonly log?: (decision: EgressDecision) => void;
  /** A tunnel with no traffic for this long is closed. */
  readonly idleTimeoutMs?: number;
}

/**
 * Creates the proxy server; the caller decides where it listens.
 *
 * Stub: answers nothing.
 */
export function createEgressProxy(_options: EgressProxyOptions): Server {
  return createServer();
}