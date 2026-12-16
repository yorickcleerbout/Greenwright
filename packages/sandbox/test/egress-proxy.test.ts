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
    const answer = await talk(
      proxy.port,
      "CONNECT registry.npmjs.org:443 HTTP/1.1\r\nHost: registry.npmjs.org:443\r\n\r\nhello through the tunnel",
      "hello through the tunnel",
    );

    expect(answer).toBe("HTTP/1.1 200 Connection Established\r\n\r\nhello through the tunnel");
    expect(proxy.opened).toEqual([`${PUBLIC}:443`]);
    expect(proxy.decisions).toEqual([{ target: "registry.npmjs.org:443", allowed: true, reason: "allowed registry" }]);
  });

  it.each([
    ["a host that is not on the list", "CONNECT example.com:443 HTTP/1.1\r\n\r\n"],
    ["a registry on another port", "CONNECT registry.npmjs.org:80 HTTP/1.1\r\n\r\n"],
    ["an IP address", `CONNECT ${PUBLIC}:443 HTTP/1.1\r\n\r\n`],
  ])("refuses a tunnel to %s, without connecting anywhere", async (_description, request) => {
    const proxy = await proxyWith([PUBLIC]);
    expect(await talk(proxy.port, request, "\r\n\r\n")).toMatch(/^HTTP\/1\.1 403 Forbidden\r\n/);
    expect(proxy.opened).toEqual([]);
    expect(proxy.decisions).toMatchObject([{ allowed: false }]);
  });

  it.each([
    ["only private addresses", ["10.0.0.5"]],
    ["a public and a private address", [PUBLIC, "127.0.0.1"]],
    ["no address at all", []],
  ])("refuses an allowed name whose DNS gives %s", async (_description, addresses) => {
    const proxy = await proxyWith(addresses);
    expect(await talk(proxy.port, "CONNECT registry.npmjs.org:443 HTTP/1.1\r\n\r\n", "\r\n\r\n")).toMatch(/^HTTP\/1\.1 403 Forbidden\r\n/);
    expect(proxy.opened).toEqual([]);
  });

  it("refuses plain HTTP: only tunnels to HTTPS are allowed", async () => {
    const proxy = await proxyWith([PUBLIC]);
    expect(await talk(proxy.port, "GET http://registry.npmjs.org/left-pad HTTP/1.1\r\nHost: registry.npmjs.org\r\n\r\n")).toMatch(
      /^HTTP\/1\.1 405 Method Not Allowed\r\n/,
    );
    expect(proxy.opened).toEqual([]);
  });

  it("answers 502 when the name does not resolve", async () => {
    const proxy = await proxyWith([], {
      lookup: async () => {
        throw new Error("ENOTFOUND");
      },
    });
    expect(await talk(proxy.port, "CONNECT registry.npmjs.org:443 HTTP/1.1\r\n\r\n")).toMatch(/^HTTP\/1\.1 502 Bad Gateway\r\n/);
  });

  it("tries the next address when one cannot be reached, IPv4 first", async () => {
    // A port with nothing listening on it: connecting there is refused at once,
    // like an IPv6 address from a container that has no IPv6 route.
    const closed = createServer();
    const deadPort = await listen(closed);
    await new Promise((resolve) => closed.close(resolve));
    started.splice(started.indexOf(closed), 1);

    const echo = await echoServer();
    const opened: string[] = [];
    const port = await listen(
      createEgressProxy({
        allowlist: ["registry.npmjs.org"],
        lookup: async () => ["2606:4700::6810:1823", "104.16.24.35", "104.16.25.35"],
        connect: (address, targetPort) => {
          opened.push(`${address}:${targetPort}`);
          return connect({ host: "127.0.0.1", port: address === "104.16.24.35" ? deadPort : echo });
        },
      }),
    );

    const answer = await talk(port, "CONNECT registry.npmjs.org:443 HTTP/1.1\r\n\r\nping", "ping");
    expect(answer).toBe("HTTP/1.1 200 Connection Established\r\n\r\nping");
    expect(opened).toEqual(["104.16.24.35:443", "104.16.25.35:443"]);
  });
});
