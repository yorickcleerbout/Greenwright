import { request } from "node:http";
import { afterEach, describe, expect, it } from "vitest";
import { REGISTRATION_STYLE_HASH, registrationDonePage, registrationRefusedPage, startCallbackServer, type CallbackServer } from "../src/index.js";

/** What a test sees of a response; status 0 means nothing answered at all. */
interface Reply {
  status: number;
  headers: Record<string, string | string[] | undefined>;
  body: string;
}

/** How a test request may differ from what a browser would normally send. */
interface RequestOptions {
  /** The HTTP method; GET unless given. */
  method?: string;
  /** The Host header; "127.0.0.1:<port>" unless given, as a browser would send. */
  host?: string;
}

/** A request to the server on 127.0.0.1, using Node's own HTTP client. */
function get(port: number, path: string, options: RequestOptions = {}): Promise<Reply> {
  return new Promise((resolve) => {
    const headers = { host: options.host ?? `127.0.0.1:${port}` };
    const req = request({ host: "127.0.0.1", port, path, method: options.method ?? "GET", headers }, (res) => {
      let body = "";
      res.setEncoding("utf8");
      res.on("data", (chunk: string) => (body += chunk));
      res.on("end", () => resolve({ status: res.statusCode ?? 0, headers: res.headers, body }));
    });
    // No answer within a second counts as "nothing answered", like a refused connection.
    req.setTimeout(1_000, () => req.destroy());
    req.on("error", () => resolve({ status: 0, headers: {}, body: "" }));
    req.end();
  });
}

/** The promise's value, or "pending" if it has not settled within `ms` milliseconds. */
function settledOrPending<T>(promise: Promise<T>, ms = 50): Promise<T | "pending"> {
  return Promise.race([promise, new Promise<"pending">((resolve) => setTimeout(() => resolve("pending"), ms))]);
}

const STATE = "c3RhdGUtZm9yLXRoaXMtcnVuLW9mLWdyZWVud3JpZ2h0";

/** Every server a test starts is stopped afterwards, even if the test failed. */
let server: CallbackServer | undefined;
afterEach(() => {
  server?.close();
  server = undefined;
});

describe("startCallbackServer", () => {
  it("serves the registration page, built for the port it listens on", async () => {
    server = await startCallbackServer({ state: STATE, page: (port) => `<p>page for port ${port}</p>` });
    const reply = await get(server.port, "/");

    expect(reply.status).toBe(200);
    expect(reply.headers["content-type"]).toBe("text/html; charset=utf-8");
    expect(reply.body).toBe(`<p>page for port ${server.port}</p>`);
  });

  it("forbids scripts and lets the page's form post only to github.com", async () => {
    server = await startCallbackServer({ state: STATE, page: () => "" });
    const reply = await get(server.port, "/");

    expect(reply.headers["content-security-policy"]).toContain("default-src 'none'");
    expect(reply.headers["content-security-policy"]).toContain("form-action https://github.com");
    // The pages' one stylesheet, by its hash, and no other style: never 'unsafe-inline'.
    expect(reply.headers["content-security-policy"]).toContain(`style-src '${REGISTRATION_STYLE_HASH}'`);
    expect(reply.headers["content-security-policy"]).not.toContain("unsafe-inline");
  });

  
  it("hands over the code from a valid callback, then stops", async () => {
    server = await startCallbackServer({ state: STATE, page: () => "" });
    const reply = await get(server.port, `/callback?code=abc123&state=${STATE}`);

    expect(reply.status).toBe(200);
    expect(reply.headers["content-type"]).toBe("text/html; charset=utf-8");
    expect(reply.body).toBe(registrationDonePage());
    expect(await server.code).toEqual({ ok: true, value: "abc123" });
    expect((await get(server.port, "/")).status).toBe(0);
  });

  it("refuses a callback with the wrong state, and keeps waiting for the real one", async () => {
    server = await startCallbackServer({ state: STATE, page: () => "" });

    const refused = await get(server.port, "/callback?code=abc123&state=forged");
    expect(refused.status).toBe(400);
    expect(refused.headers["content-type"]).toBe("text/html; charset=utf-8");
    expect(refused.body).toBe(registrationRefusedPage("the state does not match this run of greenwright init"));
    expect(await settledOrPending(server.code)).toBe("pending");

    await get(server.port, `/callback?code=def456&state=${STATE}`);
    expect(await server.code).toEqual({ ok: true, value: "def456" });
  });

  it("settles the code with an error when it is stopped first", async () => {
    server = await startCallbackServer({ state: STATE, page: () => "" });
    server.close();
    expect(await server.code).toMatchObject({ ok: false });
  });
  
  describe("only answers requests addressed to 127.0.0.1 itself (DNS rebinding)", () => {
    it.each([
      ["another name", (port: number) => `evil.example:${port}`],
      ["localhost", (port: number) => `localhost:${port}`],
      ["no port", () => "127.0.0.1"],
    ])("refuses a Host header with %s, without showing the page", async (_description, host) => {
      server = await startCallbackServer({ state: STATE, page: () => "<p>page with the state</p>" });
      const reply = await get(server.port, "/", { host: host(server.port) });

      expect(reply.status).toBe(421);
      expect(reply.body).not.toContain("page with the state");
    });

    it("refuses even a callback with the right state", async () => {
      server = await startCallbackServer({ state: STATE, page: () => "" });
      const reply = await get(server.port, `/callback?code=abc123&state=${STATE}`, { host: "evil.example" });

      expect(reply.status).toBe(421);
      expect(await settledOrPending(server.code)).toBe("pending");
    });
  });

  describe("only accepts a plain path on this server", () => {
    it.each([
      ["a full URL naming another server", `http://evil.example/callback?code=abc123&state=${STATE}`],
      ["a path naming another server", `//evil.example/callback?code=abc123&state=${STATE}`],
      ["something that is not a URL", "http://["],
    ])("refuses %s, and keeps running", async (_description, path) => {
      server = await startCallbackServer({ state: STATE, page: () => "page" });

      expect((await get(server.port, path)).status).toBe(400);
      expect(await settledOrPending(server.code)).toBe("pending");
      expect((await get(server.port, "/")).body).toBe("page");
    });
  });

  it.each(["POST", "PUT", "DELETE"])("only reads: refuses %s", async (method) => {
    server = await startCallbackServer({ state: STATE, page: () => "" });
    const reply = await get(server.port, `/callback?code=abc123&state=${STATE}`, { method });

    expect(reply.status).toBe(405);
    expect(reply.headers.allow).toBe("GET");
    expect(await settledOrPending(server.code)).toBe("pending");
  });

  
  it("gives up after its timeout, and stops", async () => {
    server = await startCallbackServer({ state: STATE, page: () => "", timeoutMs: 20 });

    expect(await settledOrPending(server.code, 1_000)).toEqual({
      ok: false,
      error: expect.stringContaining("did not call back"),
    });
    expect((await get(server.port, "/")).status).toBe(0);
  });
});