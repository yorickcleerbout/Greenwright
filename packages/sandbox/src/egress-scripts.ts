// The egress proxy runs in its own container, from a stock Node.js image. Its
// code is this package's own egress-policy.ts and egress-proxy.ts, turned into
// plain JavaScript by Node's built-in type stripping (no build tool, no extra
// dependency), plus a small entry point. The files are mounted read-only.
import { chmod, mkdir, readFile, writeFile } from "node:fs/promises";
import { stripTypeScriptTypes } from "node:module";
import { join } from "node:path";

/** The port the proxy listens on inside its container. */
export const EGRESS_PROXY_PORT = 3128;

/** Written, or why not. */
export type ScriptsOutcome = { readonly ok: true } | { readonly ok: false; readonly error: string };

/**
 * Writes the proxy's JavaScript files into `directory`.
 *
 * Stub: writes nothing.
 */
export async function writeEgressProxyScripts(_directory: string): Promise<ScriptsOutcome> {
  return { ok: false, error: "not implemented yet" };
}