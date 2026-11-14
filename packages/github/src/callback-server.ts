// A tiny, short-lived web server on this machine for the browser half of the manifest flow.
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
 * Starts the server on 127.0.0.1.
 *
 * Stub: no server; the code is an error straight away.
 */
export async function startCallbackServer(_options: CallbackServerOptions): Promise<CallbackServer> {
  return { port: 0, code: Promise.resolve({ ok: false, error: "not implemented yet" }), close: () => {} };
}