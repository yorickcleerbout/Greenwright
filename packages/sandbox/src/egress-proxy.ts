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

const DEFAULT_IDLE_TIMEOUT_MS = 60_000;

/** All addresses for a name, from the system's resolver. */
const resolveAll = async (host: string): Promise<readonly string[]> =>
  (await dnsLookup(host, { all: true, verbatim: true })).map((entry) => entry.address);

/**
 * Creates the proxy server; the caller decides where it listens. Every
 * request ends in a tunnel to an allowed registry, or in a refusal that
 * closes the connection. Nothing throws out of a request.
 */
export function createEgressProxy(options: EgressProxyOptions): Server {
  const lookup = options.lookup ?? resolveAll;
  const connect = options.connect ?? ((address: string, port: number) => netConnect({ host: address, port }));
  const log = options.log ?? (() => {});
  const idleTimeoutMs = options.idleTimeoutMs ?? DEFAULT_IDLE_TIMEOUT_MS;

  const server = createServer((request, response) => {
    // Plain HTTP would let the proxy see and forward anything: only HTTPS tunnels.
    log({ target: request.url ?? "", allowed: false, reason: "only CONNECT tunnels to HTTPS are allowed" });
    response.writeHead(405, { Allow: "CONNECT", Connection: "close" }).end();
  });

  server.on("connect", (request, client: Socket, head: Buffer) => {
    const target = request.url ?? "";
    const refuse = (reason: string, status = "403 Forbidden") => {
      log({ target, allowed: false, reason });
      client.end(`HTTP/1.1 ${status}\r\nContent-Length: 0\r\nConnection: close\r\n\r\n`);
    };
    // A client that disappears must not crash the proxy.
    client.on("error", () => client.destroy());

    const destination = parseConnectTarget(target);
    if (destination === undefined || !isAllowedDestination(destination, options.allowlist)) {
      refuse("not an allowed registry over HTTPS");
      return;
    }

    void (async () => {
      let addresses: readonly string[];
      try {
        addresses = await lookup(destination.host);
      } catch {
        refuse("the name does not resolve", "502 Bad Gateway");
        return;
      }
       // Every address must be public: a name on the list must never lead into
      // this machine or its networks, whatever its DNS says.
      const [address] = addresses;
      if (address === undefined || !addresses.every(isPublicAddress)) {
        refuse("the name resolves to an address that is not public");
        return;
      }

      const upstream = connect(address, destination.port);
      upstream.on("error", () => {
        if (client.writable) {
          refuse("the registry could not be reached", "502 Bad Gateway");
        }
        upstream.destroy();
      });
      upstream.on("connect", () => {
        log({ target, allowed: true, reason: "allowed registry" });
        client.write("HTTP/1.1 200 Connection Established\r\n\r\n");
        if (head.length > 0) {
          upstream.write(head);
        }
        // From here on the proxy only passes bytes along, in both directions.
        upstream.pipe(client);
        client.pipe(upstream);
        for (const socket of [client, upstream]) {
          socket.setTimeout(idleTimeoutMs, () => {
            client.destroy();
            upstream.destroy();
          });
          socket.on("close", () => {
            client.destroy();
            upstream.destroy();
          });
        }
      });
    })();
  });

  return server;
}