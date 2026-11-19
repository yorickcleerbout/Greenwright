// The model proxy runs in its own container from a stock Node.js image, like
// the egress proxy: its code is this package's own TypeScript, turned into
// plain JavaScript by Node's built-in type stripping, plus a small entry point.
import { chmod, mkdir, readFile, writeFile } from "node:fs/promises";
import { stripTypeScriptTypes } from "node:module";
import { join } from "node:path";

/** The ports inside the container: the proxy for sandboxes, the admin server for the host. */
export const MODEL_PROXY_PORT = 8080;
export const MODEL_ADMIN_PORT = 8081;

/** Written, or why not. */
export type ScriptsOutcome = { readonly ok: true } | { readonly ok: false; readonly error: string };

/**
 * Writes the model proxy's JavaScript files into `directory`.
 *
 * Stub: writes nothing.
 */
export async function writeModelProxyScripts(_directory: string): Promise<ScriptsOutcome> {
  return { ok: false, error: "not implemented yet" };
}