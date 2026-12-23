// The dashboard's server (ADR-0024): Greenwright's only network listener. It
// listens on this machine alone, and still trusts no one there: other users'
// programs can reach 127.0.0.1, and so can every page open in the browser.
// Each request is therefore checked in this order, and the first check that
// fails ends it: the host name it was sent to (DNS rebinding), the site it
// comes from, the method, and the token. An action (approve, ask for changes,
// retry, cancel, merge) must come from the page itself: it names its site, which a
// browser never lets another page do, and sends JSON, which no form can.
import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";
import type { RunAction, StoreResult } from "@greenwright/core";
import { parseAction, readBody } from "./action.js";
import { loadPageFiles, type PageFile } from "./page-files.js";
import { NONCE, proofFor, sameSecret } from "./proof.js";

/** The only address the dashboard ever listens on: this machine. */
export const DASHBOARD_ADDRESS = "127.0.0.1";

/** Where the data comes from: read anew for every request. */
export interface DashboardSource {
  overview(): StoreResult<unknown>;
  /** Greenwright's agents. */
  agents(): StoreResult<unknown>;
  /** One issue, or undefined when it is not tracked. */
  issue(repo: string, number: number): StoreResult<unknown>;
  /** What an issue's run said after its line at `after`, or undefined when the issue is not tracked. */
  output(repo: string, number: number, after: number): StoreResult<unknown>;
  /** The spec and plan an issue's run waits on or is built from, or undefined when it has none. */
  spec(repo: string, number: number): Promise<StoreResult<unknown>>;
  /** Carries out what a person asked for an issue's run; why not, in words for them, when it cannot be done. */
  act(repo: string, number: number, action: RunAction): StoreResult<unknown> | Promise<StoreResult<unknown>>;
  /** How the pull request an issue's run waits on stands on GitHub, or undefined when it waits on none. */
  merge(repo: string, number: number): Promise<StoreResult<unknown>>;
}

export interface DashboardServerOptions {
  /** The port to listen on; 0 for any free one. */
  readonly port: number;
  readonly token: string;
  readonly source: DashboardSource;
}

export interface DashboardServer {
  readonly port: number;
  /** The dashboard's address, without the token. */
  readonly url: string;
  /** Stops listening and ends every open connection. */
  close(): Promise<void>;
}

/** Sent with every answer, refusals included. No answer ever allows another site to read it. */
const HEADERS = {
  // Everything the page uses comes from here, and nothing in it is inline:
  // text that got into the page as markup still could not run.
  "content-security-policy": "default-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'; object-src 'none'",
  "x-content-type-options": "nosniff",
  "referrer-policy": "no-referrer",
  "cache-control": "no-store",
  "cross-origin-resource-policy": "same-origin",
  "cross-origin-opener-policy": "same-origin",
} as const;

/** /api/issues/<owner>/<name>/<number>, in the characters GitHub allows. */
const ISSUE_PATH = /^\/api\/issues\/([A-Za-z0-9-]+\/[A-Za-z0-9._-]+)\/([1-9][0-9]{0,8})(\/output|\/spec|\/merge|\/actions)?$/;
/** A line's place in a run's output. */
const PLACE = /^[0-9]{1,15}$/;

/** An answer before it is written. */
interface Answer {
  readonly status: number;
  /** A file of the page as it is, or anything else as JSON. */
  readonly body: PageFile | { readonly json: unknown };
  readonly headers?: Readonly<Record<string, string>>;
}

const refusal = (status: number, error: string, headers: Readonly<Record<string, string>> = {}): Answer => ({
  status,
  body: { json: { error } },
  headers,
});

/** Starts the server. Never throws: a port that is taken is an error result. */
export async function startDashboardServer(options: DashboardServerOptions): Promise<StoreResult<DashboardServer>> {
  const { token, source } = options;
  let page: ReadonlyMap<string, PageFile>;
  try {
    page = await loadPageFiles();
  } catch (error) {
    return { ok: false, error: `the page's files cannot be read: ${error instanceof Error ? error.message : String(error)}` };
  }
  // Known once it listens: with port 0, the system picks one.
  let port = options.port;

  const server = createServer({ requestTimeout: 10_000, headersTimeout: 5_000 }, async (request, response) => {
    let given: Answer;
    try {
      given = await answer(request);
    } catch (error) {
      given = refusal(500, `the dashboard failed: ${error instanceof Error ? error.message : String(error)}`);
    }
    write(response, given);
  });

  const problem = await new Promise<NodeJS.ErrnoException | undefined>((resolve) => {
    server.once("error", resolve);
    server.listen({ host: DASHBOARD_ADDRESS, port, exclusive: true }, () => resolve(undefined));
  });
  if (problem !== undefined) {
    return {
      ok: false,
      error: problem.code === "EADDRINUSE" ? `port ${port} of this machine is in use by another program` : `cannot listen on port ${port}: ${problem.message}`,
    };
  }
  // From here on, a failing connection must not take the process with it.
  server.on("error", () => {});
  port = (server.address() as AddressInfo).port;

  return {
    ok: true,
    value: {
      port,
      url: `http://${DASHBOARD_ADDRESS}:${port}`,
      close: () =>
        new Promise((resolve) => {
          server.close(() => resolve());
          server.closeAllConnections();
        }),
    },
  };

  /** Checks a request, and answers it. */
  async function answer(request: IncomingMessage): Promise<Answer> {
    const hosts = [`${DASHBOARD_ADDRESS}:${port}`, `localhost:${port}`];
    if (!hosts.includes(request.headers.host ?? "")) {
      return refusal(403, `this is Greenwright's dashboard, which only answers to http://${hosts[0]}`);
    }
    // Browsers name the page's site on every request it makes to another one.
    const { origin } = request.headers;
    if (origin !== undefined && !hosts.some((host) => origin === `http://${host}`)) {
      return refusal(403, "requests from other sites are refused");
    }
    const url = URL.parse(request.url ?? "/", `http://${hosts[0]}`);
    if (url === null) {
      return refusal(400, "the address cannot be read");
    }
    const issue = ISSUE_PATH.exec(url.pathname);
    const acts = issue?.[3] === "/actions";
    if (acts ? request.method !== "POST" : request.method !== "GET" && request.method !== "HEAD") {
      return refusal(405, acts ? "an action is sent, not read" : "this can only be read", { allow: acts ? "POST" : "GET, HEAD" });
    }
    if (acts && origin === undefined) {
      return refusal(403, "an action must come from the dashboard's own page");
    }
    // Before the token: this is how `greenwright dashboard` knows, before it
    // gives the token to a browser, that no other program took this port.
    const nonce = url.searchParams.get("nonce") ?? "";
    if (url.pathname === "/api/proof" && NONCE.test(nonce)) {
      return { status: 200, body: { json: { proof: proofFor(token, nonce) } } };
    }
    // The page itself needs no token: a browser cannot send one when it opens
    // an address. Its files are the same for everyone, and hold no data.
    if (!url.pathname.startsWith("/api/")) {
      const file = page.get(url.pathname);
      return file === undefined ? refusal(404, "there is nothing here") : { status: 200, body: file };
    }
    const bearer = /^Bearer (.+)$/.exec(request.headers.authorization ?? "")?.[1];
    if (bearer === undefined || !sameSecret(bearer, token)) {
      return refusal(401, "the token is missing or wrong", { "www-authenticate": "Bearer" });
    }
    if (url.pathname === "/api/overview") {
      return found(source.overview());
    }
    if (url.pathname === "/api/agents") {
      return found(source.agents());
    }
    if (issue === null) {
      return refusal(404, "there is nothing here");
    }
    const [, repo = "", number, part] = issue;
    if (part === undefined) {
      return found(source.issue(repo, Number(number)));
    }
    if (part === "/spec") {
      return found(await source.spec(repo, Number(number)));
    }
    if (part === "/merge") {
      return found(await source.merge(repo, Number(number)));
    }
    if (acts) {
      if (request.headers["content-type"] !== "application/json") {
        return refusal(415, "an action is sent as application/json");
      }
      const body = await readBody(request);
      if (body === undefined) {
        return refusal(413, "that is too long for an action");
      }
      const action = parseAction(body);
      if (action === undefined) {
        return refusal(400, "this is not an action the dashboard knows");
      }
      const done = await source.act(repo, Number(number), action);
      return done.ok ? { status: 200, body: { json: done.value } } : refusal(409, done.error);
    }
    const after = url.searchParams.get("after") ?? "0";
    return PLACE.test(after) ? found(source.output(repo, Number(number), Number(after))) : refusal(400, "after must be the number of a line");
  }
}

/** What the source gave, as an answer. */
function found(result: StoreResult<unknown>): Answer {
  if (!result.ok) {
    return refusal(500, result.error);
  }
  return result.value === undefined ? refusal(404, "Greenwright does not know this issue") : { status: 200, body: { json: result.value } };
}

function write(response: ServerResponse, { status, body, headers }: Answer): void {
  const { type, text } = "json" in body ? { type: "application/json; charset=utf-8", text: JSON.stringify(body.json) } : { type: body.type, text: body.body };
  response.writeHead(status, { ...HEADERS, "content-type": type, ...headers });
  response.end(text);
}
