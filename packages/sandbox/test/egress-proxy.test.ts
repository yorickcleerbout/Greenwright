import { connect, createServer, type AddressInfo, type Server, type Socket } from "node:net";
import { afterEach, describe, expect, it } from "vitest";
import { createEgressProxy, type EgressDecision, type EgressProxyOptions } from "../src/index.js";

const PUBLIC = "104.16.24.35";

/** Servers started by a test, closed after it. */
const started: Server[] = [];
afterEach(async () => {
  await Promise.all(started.splice(0).map((server) => new Promise((resolve) => server.close(resolve))));
});

/** Starts `server` on a free local port and returns the port. */
async function listen(server: Server): Promise<number> {
  started.push(server);
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  return (server.address() as AddressInfo).port;
}

/** A stand-in "registry": a TCP server that echoes everything back. */
async function echoServer(): Promise<number> {
  return listen(createServer((socket) => socket.pipe(socket)));
}

/**
 * A proxy whose DNS says `addresses` for every name, and whose connections
 * all go to the local echo server instead of the internet. Records every
 * connection it opens and every decision it logs.
 */
async function proxyWith(addresses: readonly string[], extra: Partial<EgressProxyOptions> = {}) {
  const echo = await echoServer();
  const opened: string[] = [];
  const decisions: EgressDecision[] = [];
  const port = await listen(
    createEgressProxy({
      allowlist: ["registry.npmjs.org"],
      lookup: async () => addresses,
      connect: (address, targetPort) => {
        opened.push(`${address}:${targetPort}`);
        return connect({ host: "127.0.0.1", port: echo });
      },
      log: (decision) => decisions.push(decision),
      ...extra,
    }),
  );
  return { port, opened, decisions };
}

/** Sends `request` to the proxy and collects everything it answers until it closes or `untilText` appears. */
async function talk(port: number, request: string, untilText?: string): Promise<string> {
  return new Promise((resolve) => {
    const socket: Socket = connect({ host: "127.0.0.1", port });
    let received = "";
    socket.on("data", (chunk) => {
      received += chunk.toString("utf8");
      if (untilText !== undefined && received.includes(untilText)) {
        socket.destroy();
        resolve(received);
      }
    });
    socket.on("close", () => resolve(received));
    socket.on("error", () => resolve(received));
    socket.write(request);
  });
}

describe("createEgressProxy", () => {
  it("opens a tunnel to an allowed registry, and passes bytes both ways", async () => {
    const proxy = await proxyWith([PUBLIC]);
    const answer = await talk(proxy.port, "CONNECT registry.npmjs.org:443 HTTP/1.1\r\nHost: registry.npmjs.org:443\r\n\r\nhello through the tunnel", "hello through the tunnel");

    expect(answer).toBe("HTTP/1.1 200 Connection Established\r\n\r\nhello through the tunnel");
    expect(proxy.opened).toEqual([`${PUBLIC}:443`]);
    expect(proxy.decisions).toEqual([{ target: "registry.npmjs.org:443", allowed: true, reason: "allowed registry" }]);
  });
});