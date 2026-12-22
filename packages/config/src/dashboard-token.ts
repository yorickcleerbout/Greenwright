// The dashboard's token (ADR-0024): what a browser must know to see the
// dashboard's data or act through it. Made once, kept in ~/.greenwright, as
// private as the App's key, and replaced by deleting it.
import { randomBytes } from "node:crypto";
import { homedir } from "node:os";
import { createNewFile, readPrivateFile, resolveHomePath } from "./files.js";
import type { KeyFileOptions } from "./key-file.js";
import type { ConfigResult } from "./result.js";

/** Where the token lives. */
export const DEFAULT_DASHBOARD_TOKEN_PATH = "~/.greenwright/dashboard.token";

/** 32 random bytes in base64url: safe in an address and in a header. */
const TOKEN = /^[A-Za-z0-9_-]{43}$/;
const MAX_TOKEN_FILE_SIZE = 1024;

const fail = (path: string, message: string): { readonly ok: false; readonly errors: [{ path: string; message: string }] } => ({
  ok: false,
  errors: [{ path, message }],
});

/** The token, or undefined when none was made yet. No error ever contains it. Never throws. */
export async function readDashboardToken(options: KeyFileOptions = {}): Promise<ConfigResult<string | undefined>> {
  const path = resolveHomePath(DEFAULT_DASHBOARD_TOKEN_PATH, options.home ?? homedir());
  if (path === undefined) {
    return fail(DEFAULT_DASHBOARD_TOKEN_PATH, "the home directory is not an absolute path");
  }
  const read = await readPrivateFile(path, "the dashboard's token", MAX_TOKEN_FILE_SIZE, options.uid ?? process.getuid?.());
  if (!read.ok) {
    return read.message.endsWith("does not exist") ? { ok: true, value: undefined } : fail(path, read.message);
  }
  const token = read.text.replace(/\r?\n$/, "");
  return TOKEN.test(token)
    ? { ok: true, value: token }
    : fail(path, `${path} does not contain a token Greenwright made; delete it, and greenwright start makes a new one`);
}

/** The token, made now if there is none. One that cannot be used is refused, never replaced. Never throws. */
export async function ensureDashboardToken(options: KeyFileOptions = {}): Promise<ConfigResult<string>> {
  const existing = await readDashboardToken(options);
  if (!existing.ok) {
    return existing;
  }
  if (existing.value !== undefined) {
    return { ok: true, value: existing.value };
  }
  // Resolved just above, by readDashboardToken.
  const path = resolveHomePath(DEFAULT_DASHBOARD_TOKEN_PATH, options.home ?? homedir()) ?? DEFAULT_DASHBOARD_TOKEN_PATH;
  const token = randomBytes(32).toString("base64url");
  const problem = await createNewFile(path, `${token}\n`, 0o600, "the dashboard's token");
  return problem === undefined ? { ok: true, value: token } : fail(path, problem);
}
