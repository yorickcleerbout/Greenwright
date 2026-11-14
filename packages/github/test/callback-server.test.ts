import { request } from "node:http";
import { afterEach, describe, expect, it } from "vitest";
import { startCallbackServer, type CallbackServer } from "../src/index.js";

/** What a test sees of a response; status 0 means nothing answered at all. */
interface Reply {
  status: number;
  headers: Record<string, string | string[] | undefined>;
  body: string;
}

/** A GET request to the server on 127.0.0.1, using Node's own HTTP client. */
function get(port: number, path: string): Promise<Reply> {
  return new Promise((resolve) => {
    const req = request({ host: "127.0.0.1", port, path, method: "GET" }, (res) => {
      let body = "";
      res.setEncoding("utf8");
      res.on("data", (chunk: string) => (body += chunk));
      res.on("end", () => resolve({ status: res.statusCode ?? 0, headers: res.headers, body }));
    });
    req.on("error", () => resolve({ status: 0, headers: {}, body: "" }));
    req.end();
  });
}

/** "pending" if the promise has not settled within a short while. */
function settledOrPending<T>(promise: Promise<T>): Promise<T | "pending"> {
  return Promise.race([promise, new Promise<"pending">((resolve) => setTimeout(() => resolve("pending"), 50))]);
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
  });

  
  it("hands over the code from a valid callback, then stops", async () => {
    server = await startCallbackServer({ state: STATE, page: () => "" });
    const reply = await get(server.port, `/callback?code=abc123&state=${STATE}`);

    expect(reply.status).toBe(200);
    expect(await server.code).toEqual({ ok: true, value: "abc123" });
    expect((await get(server.port, "/")).status).toBe(0);
  });

  it("refuses a callback with the wrong state, and keeps waiting for the real one", async () => {
    server = await startCallbackServer({ state: STATE, page: () => "" });

    expect((await get(server.port, "/callback?code=abc123&state=forged")).status).toBe(400);
    expect(await settledOrPending(server.code)).toBe("pending");

    await get(server.port, `/callback?code=def456&state=${STATE}`);
    expect(await server.code).toEqual({ ok: true, value: "def456" });
  });

  it("settles the code with an error when it is stopped first", async () => {
    server = await startCallbackServer({ state: STATE, page: () => "" });
    server.close();
    expect(await server.code).toMatchObject({ ok: false });
  });
});