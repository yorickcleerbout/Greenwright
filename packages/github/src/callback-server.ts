// A tiny, short-lived web server on this machine for the browser half of the manifest flow.
import { createServer, type ServerResponse } from "node:http";
import { checkCallback } from "./callback.js";
import { REGISTRATION_STYLE_HASH, registrationDonePage, registrationRefusedPage } from "./registration.js";
import type { Result } from "./result.js";

/** What startCallbackServer needs to know. */
export interface CallbackServerOptions {
  /** The state createState() made for this run. */
  readonly state: string;
  /** Builds the registration page once the port is known (the manifest's redirect URL needs it). */
  readonly page: (port: number) => string;
  /** How long to wait for GitHub's callback. Defaults to an hour, GitHub's own limit. */
  readonly timeoutMs?: number;
}

/** A running callback server. */
export interface CallbackServer {
  /** The port the operating system chose for the server. */
  readonly port: number;
  /** Settles once: with the code from the first valid callback, or with an error. */
  readonly code: Promise<Result<string>>;
  /** Stops the server; a `code` that has not settled yet settles with an error. */
  close(): void;
}

/**
 * Sent with every response. The pages need no scripts and load nothing, so
 * the Content-Security-Policy allows nothing at all, except their one
 * stylesheet, named by its hash (never 'unsafe-inline'), and posting the one
 * form to github.com. Even if something were injected into a page, the
 * browser would refuse to run it, style with it, or send data anywhere else.
 */
const SECURITY_HEADERS = {
  "Content-Security-Policy": `default-src 'none'; style-src '${REGISTRATION_STYLE_HASH}'; form-action https://github.com; base-uri 'none'; frame-ancestors 'none'`,
  "Referrer-Policy": "no-referrer",
  "Cache-Control": "no-store",
  "X-Content-Type-Options": "nosniff",
  Connection: "close",
} as const;

/** GitHub requires the whole manifest flow to finish within an hour; waiting longer is pointless. */
const DEFAULT_TIMEOUT_MS = 60 * 60 * 1000;

/**
 * Starts the server on 127.0.0.1, on a port the operating system picks.
 * Only this machine can reach 127.0.0.1, never the network.
 */
export async function startCallbackServer(options: CallbackServerOptions): Promise<CallbackServer> {
  let port = 0;

  // `code` is a promise that this function settles itself, exactly once:
  // either with the first valid callback, or when the server is closed.
  let settle: (result: Result<string>) => void = () => {};
  const code = new Promise<Result<string>>((resolve) => {
    settle = resolve;
  });

  let finished = false;
  let timer: NodeJS.Timeout | undefined;

  const finish = (result: Result<string>): void => {
    if (finished) {
      return;
    }
    finished = true;
    clearTimeout(timer);
    settle(result);
    server.close();
  };

  const server = createServer((request, response) => {
    // DNS rebinding: a web page can make the browser send requests to this
    // server under the page's own domain name (re-pointed to 127.0.0.1), and
    // then read the answers, including the state inside the page. Those
    // requests carry the page's name in the Host header, so anything not
    // addressed to exactly "127.0.0.1:<port>" is refused before anything else.
    if (request.headers.host !== `127.0.0.1:${port}`) {
      send(response, 421, "text/plain; charset=utf-8", "Misdirected request");
      return;
    }

    // Only reading: the browser only ever needs GET for this flow.
    if (request.method !== "GET") {
      response.setHeader("Allow", "GET");
      send(response, 405, "text/plain; charset=utf-8", "Method not allowed");
      return;
    }

    const url = parseTarget(request.url, port);
    if (url === undefined) {
      send(response, 400, "text/plain; charset=utf-8", "Bad request");
      return;
    }

    if (url.pathname === "/") {
      send(response, 200, "text/html; charset=utf-8", options.page(port));
      return;
    }
    if (url.pathname === "/callback") {
      const result = checkCallback(url, options.state);
      if (!result.ok) {
        // Refuse, but keep waiting: a stray or forged request must not end the
        // flow, and it cannot complete it either without the right state.
        send(response, 400, "text/html; charset=utf-8", registrationRefusedPage(result.error));
        return;
      }
      send(response, 200, "text/html; charset=utf-8", registrationDonePage());
      finish(result);
      return;
    }
    send(response, 404, "text/plain; charset=utf-8", "Not found");
  });

  // Port 0 asks the operating system for any free port.
  await new Promise<void>((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", resolve);
  });

  const address = server.address();
  port = typeof address === "object" && address !== null ? address.port : 0;

  const timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  timer = setTimeout(() => {
    finish({ ok: false, error: `GitHub did not call back within ${Math.round(timeoutMs / 60_000)} minutes` });
  }, timeoutMs);
  // unref: this timer alone must not keep Node running once everything else is done.
  timer.unref();

  return {
    port,
    code,
    close: () => finish({ ok: false, error: "greenwright init was stopped before GitHub called back" }),
  };
}

/**
 * The request's target as a URL on this server, or undefined. A target can
 * name another server ("http://elsewhere/..." or "//elsewhere/...") or not be
 * a URL at all ("http://["), and `new URL` throws on the latter: an uncaught
 * throw in a request handler would crash `greenwright init` with one request.
 */
function parseTarget(target: string | undefined, port: number): URL | undefined {
  const origin = `http://127.0.0.1:${port}`;
  try {
    const url = new URL(target ?? "/", origin);
    return url.origin === origin ? url : undefined;
  } catch {
    return undefined;
  }
}

/** Writes a complete response with the security headers. */
function send(response: ServerResponse, status: number, contentType: string, body: string): void {
  response.writeHead(status, { ...SECURITY_HEADERS, "Content-Type": contentType });
  response.end(body);
}
