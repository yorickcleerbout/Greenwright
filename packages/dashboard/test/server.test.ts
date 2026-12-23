import { randomBytes } from "node:crypto";
import { createServer, request, type IncomingHttpHeaders, type Server } from "node:http";
import { connect } from "node:net";
import { afterEach, describe, expect, it } from "vitest";
import { probeDashboard, startDashboardServer, type DashboardServer, type DashboardSource } from "../src/index.js";

const TOKEN = randomBytes(32).toString("base64url");
const OVERVIEW = { issues: [{ repo: "acme/shop", number: 7, title: "<img src=x onerror=alert(1)>" }] };

const closing: (() => Promise<void>)[] = [];
afterEach(async () => {
  for (const close of closing.splice(0)) await close();
});

/** A running dashboard, and what its source was asked. */
async function start(source: Partial<DashboardSource> = {}): Promise<DashboardServer & { readonly asked: string[] }> {
  const asked: string[] = [];
  const started = await startDashboardServer({
    port: 0,
    token: TOKEN,
    source: {
      overview: () => (asked.push("overview"), { ok: true, value: OVERVIEW }),
      agents: () => (asked.push("agents"), { ok: true, value: [{ name: "builder" }] }),
      issue: (repo, number) => (asked.push(`${repo}#${number}`), { ok: true, value: number === 7 ? { number } : undefined }),
      output: (repo, number, after) => (
        asked.push(`${repo}#${number} after ${after}`),
        { ok: true, value: number === 7 ? { lines: [], last: after } : undefined }
      ),
      spec: async (repo, number) => (asked.push(`${repo}#${number} spec`), { ok: true, value: number === 7 ? { spec: "# A" } : undefined }),
      merge: async (repo, number) => (
        asked.push(`${repo}#${number} merge`),
        number === 9 ? { ok: false, error: "GitHub does not answer" } : { ok: true, value: number === 7 ? { pull: 31 } : undefined }
      ),
      act: (repo, number, action) => (
        asked.push(`${repo}#${number} ${JSON.stringify(action)}`),
        number === 7 ? { ok: true, value: { kind: "cancelled" } } : { ok: false, error: "the run is over already" }
      ),
      ...source,
    },
  });
  expect(started).toMatchObject({ ok: true });
  if (!started.ok) throw new Error("unreachable: checked just above");
  closing.push(() => started.value.close());
  return { ...started.value, asked };
}

interface Answer {
  readonly status: number;
  readonly headers: IncomingHttpHeaders;
  readonly body: string;
}

/** One request, with exactly these headers: node:http lets a test set Host and Origin, which fetch does not. */
function ask(port: number, path: string, headers: Record<string, string> = {}, method = "GET", sentBody = ""): Promise<Answer> {
  return new Promise((resolve, reject) => {
    const sent = request({ host: "127.0.0.1", port, path, method, headers, agent: false }, (response) => {
      let body = "";
      response.setEncoding("utf8");
      response.on("data", (chunk: string) => (body += chunk));
      response.on("end", () => resolve({ status: response.statusCode ?? 0, headers: response.headers, body }));
    });
    sent.on("error", reject);
    sent.end(sentBody);
  });
}
const BEARER = { authorization: `Bearer ${TOKEN}` };

describe("the dashboard's server (ADR-0024)", () => {
  it("gives the data to whoever sends the token in the header, and tells everyone else the same nothing", async () => {
    const { port, url, asked } = await start();
    expect(url).toBe(`http://127.0.0.1:${port}`);
    const refused = await Promise.all([
      ask(port, "/api/overview"),
      ask(port, "/api/overview", { authorization: `Bearer ${TOKEN.slice(0, -1)}` }),
      ask(port, "/api/overview", { authorization: `Bearer ${randomBytes(32).toString("base64url")}` }),
      ask(port, "/api/overview", { authorization: `Basic ${TOKEN}` }),
      ask(port, `/api/overview?token=${TOKEN}`),
      ask(port, "/api/overview", { cookie: `token=${TOKEN}` }),
      // What exists is not told either.
      ask(port, "/api/nothing"),
    ]);
    expect(refused.map(({ status, body }) => ({ status, body }))).toEqual(
      refused.map(() => ({ status: 401, body: '{"error":"the token is missing or wrong"}' })),
    );
    expect(asked).toEqual([]);

    const answer = await ask(port, "/api/overview", BEARER);
    expect(answer).toMatchObject({ status: 200, headers: { "content-type": "application/json; charset=utf-8" } });
    expect(JSON.parse(answer.body)).toEqual(OVERVIEW);
  });

  it("refuses a request for any other host name, whatever token it has: a website whose name points here (DNS rebinding)", async () => {
    const { port, asked } = await start();
    for (const host of [`evil.example:${port}`, "127.0.0.1", `127.0.0.1:${port + 1}`, `127.0.0.1.evil.example:${port}`]) {
      expect(await ask(port, "/api/overview", { ...BEARER, host })).toMatchObject({ status: 403 });
      expect(await ask(port, `/api/proof?nonce=${"a".repeat(43)}`, { host })).toMatchObject({ status: 403 });
    }
    expect(asked).toEqual([]);
    expect(await ask(port, "/api/overview", { ...BEARER, host: `localhost:${port}` })).toMatchObject({ status: 200 });
  });

  it("refuses a request another site's page makes", async () => {
    const { port, asked } = await start();
    for (const origin of ["https://evil.example", "null", `http://127.0.0.1:${port + 1}`, `https://127.0.0.1:${port}`]) {
      expect(await ask(port, "/api/overview", { ...BEARER, origin })).toMatchObject({ status: 403 });
    }
    expect(asked).toEqual([]);
    expect(await ask(port, "/api/overview", { ...BEARER, origin: `http://127.0.0.1:${port}` })).toMatchObject({ status: 200 });
  });

  it("protects the page with every answer, a refusal too, and never allows another site to read one", async () => {
    const { port } = await start();
    for (const answer of [await ask(port, "/api/overview", BEARER), await ask(port, "/api/overview"), await ask(port, "/nothing")]) {
      expect(answer.headers).toMatchObject({
        "content-security-policy": "default-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'; object-src 'none'",
        "x-content-type-options": "nosniff",
        "referrer-policy": "no-referrer",
        "cache-control": "no-store",
        "cross-origin-resource-policy": "same-origin",
      });
      expect(answer.headers).not.toHaveProperty("access-control-allow-origin");
      expect(answer.headers).not.toHaveProperty("set-cookie");
    }
  });

  it("only reads, answers one issue by its repository and number, and says what it does not have", async () => {
    const { port, asked } = await start();
    expect(await ask(port, "/api/overview", BEARER, "POST")).toMatchObject({ status: 405, headers: { allow: "GET, HEAD" } });
    expect(asked).toEqual([]);
    expect(await ask(port, "/api/issues/acme/shop/7", BEARER)).toMatchObject({ status: 200, body: '{"number":7}' });
    expect(await ask(port, "/api/issues/acme/shop/8", BEARER)).toMatchObject({ status: 404 });
    expect(asked).toEqual(["acme/shop#7", "acme/shop#8"]);
    for (const path of ["/api/issues/acme/shop/0", "/api/issues/acme/shop/7/x", "/api/issues/acme%2Fshop/7", "/api/issues/../../etc/7", "/etc/passwd"]) {
      expect(await ask(port, path, BEARER)).toMatchObject({ status: 404 });
    }
    expect(asked).toHaveLength(2);
  });

  it("gives what a run said from any line on, to whoever has the token", async () => {
    const { port, asked } = await start();
    expect(await ask(port, "/api/issues/acme/shop/7/output?after=41", BEARER)).toMatchObject({ status: 200, body: '{"lines":[],"last":41}' });
    expect(await ask(port, "/api/issues/acme/shop/7/output", BEARER)).toMatchObject({ status: 200, body: '{"lines":[],"last":0}' });
    expect(await ask(port, "/api/issues/acme/shop/8/output", BEARER)).toMatchObject({ status: 404 });
    expect(asked).toEqual(["acme/shop#7 after 41", "acme/shop#7 after 0", "acme/shop#8 after 0"]);
    expect(await ask(port, "/api/issues/acme/shop/7/output?after=1")).toMatchObject({ status: 401 });
    for (const after of ["-1", "1.5", "x", "", "9".repeat(17)]) {
      expect(await ask(port, `/api/issues/acme/shop/7/output?after=${after}`, BEARER)).toMatchObject({ status: 400 });
    }
    expect(asked).toHaveLength(3);
  });

  it("gives the agents to whoever has the token, to read and no more", async () => {
    const { port, asked } = await start();
    expect(await ask(port, "/api/agents", BEARER)).toMatchObject({ status: 200, body: '[{"name":"builder"}]' });
    expect(asked).toEqual(["agents"]);
    expect(await ask(port, "/api/agents")).toMatchObject({ status: 401 });
    const headers = { ...BEARER, origin: `http://127.0.0.1:${port}`, "content-type": "application/json" };
    expect(await ask(port, "/api/agents", headers, "PUT", "[]")).toMatchObject({ status: 405 });
    expect(asked).toEqual(["agents"]);
  });

  it("gives the spec of a run, to whoever has the token, and says when it has none or cannot be read", async () => {
    const { port, asked } = await start();
    expect(await ask(port, "/api/issues/acme/shop/7/spec")).toMatchObject({ status: 401 });
    expect(asked).toEqual([]);
    expect(await ask(port, "/api/issues/acme/shop/7/spec", BEARER)).toMatchObject({ status: 200, body: '{"spec":"# A"}' });
    expect(await ask(port, "/api/issues/acme/shop/8/spec", BEARER)).toMatchObject({ status: 404 });
    const failing = await start({ spec: async () => ({ ok: false, error: "GitHub does not answer" }) });
    expect(await ask(failing.port, "/api/issues/acme/shop/7/spec", BEARER)).toMatchObject({ status: 500, body: '{"error":"GitHub does not answer"}' });
  });

  it("gives how the pull request of a run stands, to whoever has the token, and says when it waits on none or cannot be read", async () => {
    const { port, asked } = await start();
    expect(await ask(port, "/api/issues/acme/shop/7/merge", BEARER)).toMatchObject({ status: 200, body: '{"pull":31}' });
    expect(await ask(port, "/api/issues/acme/shop/8/merge", BEARER)).toMatchObject({ status: 404 });
    expect(await ask(port, "/api/issues/acme/shop/9/merge", BEARER)).toMatchObject({ status: 500, body: '{"error":"GitHub does not answer"}' });
    expect(asked).toEqual(["acme/shop#7 merge", "acme/shop#8 merge", "acme/shop#9 merge"]);
    // Reading it never merges, and asking for that takes an action.
    expect(await ask(port, "/api/issues/acme/shop/7/merge")).toMatchObject({ status: 401 });
    const headers = { ...BEARER, origin: `http://127.0.0.1:${port}`, "content-type": "application/json" };
    expect(await ask(port, "/api/issues/acme/shop/7/merge", headers, "PUT", "{}")).toMatchObject({ status: 405 });
    expect(asked).toHaveLength(3);
  });

  describe("an action", () => {
    const HEAD = "a".repeat(40);
    const HASH = "3f9c2e1a7b4d".padEnd(64, "0");
    const PATH = "/api/issues/acme/shop/7/actions";
    const own = (port: number) => ({ ...BEARER, origin: `http://127.0.0.1:${port}`, "content-type": "application/json" });

    it("is carried out for the dashboard's own page, and answered with where the run is now, or why it was not", async () => {
      const { port, asked } = await start();
      const actions = [
        { kind: "approve", specHash: HASH },
        { kind: "revise", specHash: HASH, notes: "Also cover <b>SAVE20</b>" },
        { kind: "retry" },
        { kind: "cancel" },
        { kind: "merge", headSha: HEAD },
      ];
      for (const action of actions) {
        expect(await ask(port, PATH, own(port), "POST", JSON.stringify(action))).toMatchObject({ status: 200, body: '{"kind":"cancelled"}' });
      }
      expect(asked).toEqual(actions.map((action) => `acme/shop#7 ${JSON.stringify(action)}`));
      expect(await ask(port, PATH.replace("7", "8"), own(port), "POST", '{"kind":"cancel"}')).toMatchObject({
        status: 409,
        body: '{"error":"the run is over already"}',
      });
    });

    it("is refused, and nothing done, unless the page itself asks it, with the token, as JSON", async () => {
      const { port, asked } = await start();
      const cancel = '{"kind":"cancel"}';
      const { origin: _origin, ...withoutOrigin } = own(port);
      const { authorization: _token, ...withoutToken } = own(port);
      for (const [headers, status] of [
        // A program, or a page that hides where it is from.
        [withoutOrigin, 403],
        [{ ...own(port), origin: "null" }, 403],
        [{ ...own(port), origin: "https://evil.example" }, 403],
        [{ ...own(port), host: "evil.example" }, 403],
        [withoutToken, 401],
        [{ ...own(port), authorization: `Bearer ${randomBytes(32).toString("base64url")}` }, 401],
        // What a form on another site can send.
        [{ ...own(port), "content-type": "text/plain" }, 415],
      ] as const) {
        expect({ headers, status: (await ask(port, PATH, headers, "POST", cancel)).status }).toEqual({ headers, status });
      }
      expect(await ask(port, PATH, BEARER)).toMatchObject({ status: 405, headers: { allow: "POST" } });
      expect(asked).toEqual([]);
    });

    it("is refused when it is not one of the five, says too little or too much, or is too long", async () => {
      const { port, asked } = await start();
      for (const body of [
        "",
        "not json",
        "null",
        "[]",
        '{"kind":"merge"}',
        `{"kind":"merge","headSha":"${HEAD.slice(0, 7)}"}`,
        `{"kind":"merge","headSha":"${HEAD}","method":"squash"}`,
        `{"kind":"merge","headSha":"${HEAD}","specHash":"${HASH}"}`,
        `{"kind":"cancel","headSha":"${HEAD}"}`,
        '{"kind":"constructor"}',
        '{"kind":"approve"}',
        '{"kind":"approve","specHash":"3f9c2e1a7b4d"}',
        `{"kind":"approve","specHash":["${HASH}"]}`,
        `{"kind":"revise","specHash":"${HASH}"}`,
        `{"kind":"revise","specHash":"${HASH}","notes":7}`,
        '{"kind":"cancel","force":true}',
      ]) {
        expect({ body, status: (await ask(port, PATH, own(port), "POST", body)).status }).toEqual({ body, status: 400 });
      }
      const long = JSON.stringify({ kind: "revise", specHash: HASH, notes: "x".repeat(16 * 1024) });
      expect(await ask(port, PATH, own(port), "POST", long)).toMatchObject({ status: 413 });
      expect(asked).toEqual([]);
      // The server goes on as before.
      expect(await ask(port, "/api/overview", BEARER)).toMatchObject({ status: 200 });
    });
  });

  it("hands out the page and everything it uses without the token, since a browser cannot send one, and nothing in it runs inline", async () => {
    const { port, asked } = await start();
    const page = await ask(port, "/");
    expect(page).toMatchObject({ status: 200, headers: { "content-type": "text/html; charset=utf-8" } });
    expect(page.headers["content-security-policy"]).toContain("default-src 'self'");
    // The policy would block these: the page must do without.
    expect(page.body).not.toMatch(/<script(?![^>]*\ssrc=)|<style|\sstyle=|\son[a-z]+=|https?:\/\/(?!www\.w3\.org\/2000\/svg)/i);

    // Follow what it links to, and what that imports in turn: all of it is here, as what it is.
    const types: Record<string, string> = { js: "text/javascript; charset=utf-8", css: "text/css; charset=utf-8", svg: "image/svg+xml" };
    const waiting = [...page.body.matchAll(/(?:src|href)="(\/[^"]+)"/g)].map((match) => match[1] ?? "");
    expect(waiting).toEqual(expect.arrayContaining(["/style.css", "/icon.svg", "/main.js"]));
    const seen = new Set<string>();
    for (let path = waiting.pop(); path !== undefined; path = waiting.pop()) {
      if (seen.has(path)) continue;
      seen.add(path);
      const file = await ask(port, path);
      expect({ path, status: file.status, type: file.headers["content-type"] }).toEqual({ path, status: 200, type: types[path.split(".").at(-1) ?? ""] });
      if (path.endsWith(".js")) {
        expect(file.body).not.toMatch(/import type|: string\b/);
        for (const match of file.body.matchAll(/from "([^"]+)"/g)) waiting.push(new URL(match[1] ?? "", `http://x${path}`).pathname);
      }
    }
    // Every part the page's code looks for, the tabs at the side among them.
    const { body: html } = await ask(port, "/");
    const { body: code } = await ask(port, "/app.js");
    const parts = [...code.matchAll(/part\("([a-z-]+)"\)/g)].map(([, id]) => id);
    expect(parts).toEqual(expect.arrayContaining(["view", "to-runs", "to-agents"]));
    expect(parts.filter((id) => !html.includes(`id="${id}"`))).toEqual([]);
    expect(html).toMatch(/<nav [^>]*aria-label="Dashboard"/);
    expect([...seen].sort()).toEqual(["/app.js", "/icon.svg", "/main.js", "/markdown.js", "/style.css", "/tree.js", "/views.js"]);
    expect(asked).toEqual([]);

    expect(await ask(port, "/", { host: `evil.example:${port}` })).toMatchObject({ status: 403 });
    for (const path of ["/main.ts", "/app.ts", "/server.js", "/../server.js", "/page/app.js", "/index.html"])
      expect(await ask(port, path)).toMatchObject({ status: 404 });
  });

  it("says when the store cannot be read, and goes on after a source that throws", async () => {
    const { port } = await start({
      overview: () => ({ ok: false, error: "the store failed: disk I/O error" }),
      issue: () => {
        throw new Error("unexpected");
      },
    });
    expect(await ask(port, "/api/overview", BEARER)).toMatchObject({ status: 500, body: '{"error":"the store failed: disk I/O error"}' });
    expect(await ask(port, "/api/issues/acme/shop/7", BEARER)).toMatchObject({ status: 500, body: '{"error":"the dashboard failed: unexpected"}' });
    expect(await ask(port, "/api/overview")).toMatchObject({ status: 401 });
  });

  it("listens on 127.0.0.1 alone, says when the port is taken, and frees it when closed, open connections included", async () => {
    const first = await start();
    // Another loopback address reaches a server that listens on every address, and not this one.
    const elsewhere = await new Promise<string>((resolve) => {
      const socket = connect({ host: "127.0.0.2", port: first.port, timeout: 1_000 });
      const end = (result: string) => (socket.destroy(), resolve(result));
      socket.on("connect", () => end("connected"));
      socket.on("error", () => end("refused"));
      socket.on("timeout", () => end("refused"));
    });
    expect(elsewhere).toBe("refused");

    const options = {
      port: first.port,
      token: TOKEN,
      source: {
        overview: () => ({ ok: true as const, value: {} }),
        agents: () => ({ ok: true as const, value: [] }),
        issue: () => ({ ok: true as const, value: {} }),
        output: () => ({ ok: true as const, value: {} }),
        act: () => ({ ok: true as const, value: {} }),
        spec: async () => ({ ok: true as const, value: {} }),
        merge: async () => ({ ok: true as const, value: {} }),
      },
    };
    expect(await startDashboardServer(options)).toEqual({ ok: false, error: `port ${first.port} of this machine is in use by another program` });

    const idle = connect({ host: "127.0.0.1", port: first.port });
    await new Promise((resolve) => idle.on("connect", resolve));
    idle.on("error", () => {});
    await first.close();
    const second = await startDashboardServer(options);
    expect(second).toMatchObject({ ok: true });
    if (second.ok) await second.value.close();
  });
});

describe("probeDashboard", () => {
  it("knows this Greenwright's dashboard from a free port, one with another token, and a program that only listens there", async () => {
    const { port } = await start();
    expect(await probeDashboard(port, TOKEN)).toBe("ours");
    expect(await probeDashboard(port, randomBytes(32).toString("base64url"))).toBe("other");

    // Whoever took the port while Greenwright was not running: it learns nothing it could use.
    const heard: string[] = [];
    const impostor: Server = createServer((incoming, response) => {
      heard.push(`${incoming.url} ${JSON.stringify(incoming.headers)}`);
      response.end('{"proof":"trust me"}');
    });
    await new Promise<void>((resolve) => impostor.listen(0, "127.0.0.1", resolve));
    const taken = (impostor.address() as { port: number }).port;
    expect(await probeDashboard(taken, TOKEN)).toBe("other");
    expect(heard).toHaveLength(1);
    expect(heard.join()).not.toContain(TOKEN);
    await new Promise((resolve) => impostor.close(resolve));
    expect(await probeDashboard(taken, TOKEN)).toBe("free");
  });
});
