// The dashboard's token (ADR-0024): what a browser must know to see the
// dashboard's data or act through it. Made once, kept in ~/.greenwright, as
// private as the App's key, and replaced by deleting it.
import type { KeyFileOptions } from "./key-file.js";
import type { ConfigResult } from "./result.js";

/** Where the token lives. */
export const DEFAULT_DASHBOARD_TOKEN_PATH = "~/.greenwright/dashboard.token";

/** The token, or undefined when none was made yet. No error ever contains it. Never throws. */
export async function readDashboardToken(_options: KeyFileOptions = {}): Promise<ConfigResult<string | undefined>> {
  return { ok: false, errors: [{ path: "", message: "not implemented" }] };
}

/** The token, made now if there is none. One that cannot be used is refused, never replaced. Never throws. */
export async function ensureDashboardToken(_options: KeyFileOptions = {}): Promise<ConfigResult<string>> {
  return { ok: false, errors: [{ path: "", message: "not implemented" }] };
}
