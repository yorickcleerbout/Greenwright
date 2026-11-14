// A tiny, short-lived web server on this machine for the browser half of the manifest flow.
import { createServer, type ServerResponse } from "node:http";
import type { Result } from "./result.js";

/** What startCallbackServer needs to know. */
export interface CallbackServerOptions {
  /** The state createState() made for this run. */
  readonly state: string;
  /** Builds the registration page once the port is known (the manifest's redirect URL needs it). */
  readonly page: (port: number) => string;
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
 * Sent with every response. The page needs no scripts, styles or images, so
 * the Content-Security-Policy allows nothing at all, except posting its one
 * form to github.com. Even if something were injected into the page, the
 * browser would refuse to run it or to send data anywhere else.
 */
const SECURITY_HEADERS = {
  "Content-Security-Policy": "default-src 'none'; form-action https://github.com; base-uri 'none'; frame-ancestors 'none'",
  "Referrer-Policy": "no-referrer",
  "Cache-Control": "no-store",
  "X-Content-Type-Options": "nosniff",
  Connection: "close",
} as const;

/**
 * Starts the server on 127.0.0.1, on a port the operating system picks.
 * Only this machine can reach 127.0.0.1, never the network.
 */
export async function startCallbackServer(options: CallbackServerOptions): Promise<CallbackServer> {
  let port = 0;

  const server = createServer((request, response) => {
    const url = new URL(request.url ?? "/", `http://127.0.0.1:${port}`);
    if (url.pathname === "/") {
      send(response, 200, "text/html; charset=utf-8", options.page(port));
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

  return {
    port,
    code: Promise.resolve({ ok: false, error: "not implemented yet" }),
    close: () => {
      server.close();
    },
  };
}

/** Writes a complete response with the security headers. */
function send(response: ServerResponse, status: number, contentType: string, body: string): void {
  response.writeHead(status, { ...SECURITY_HEADERS, "Content-Type": contentType });
  response.end(body);
}