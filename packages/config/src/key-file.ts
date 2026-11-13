import type { ConfigResult } from "./result.js";

/** The host config key that names the file; every error is reported against it. */
const KEY_PATH = "github.private_key_path";

/** Lets tests (and callers) say who "~" and "the owner" are; the defaults are the current user. */
export interface KeyFileOptions {
  /** The directory "~" stands for. Defaults to the current user's home directory. */
  readonly home?: string;
  /** The user id that must own the file. Defaults to the id of the running process. */
  readonly uid?: number;
}

/**
 * Reads the GitHub App private key named in the host config, after checking
 * that the file is safe to use. Never throws: every outcome is a ConfigResult.
 *
 * Stub: refuses every file.
 */
export async function readPrivateKey(
  _configuredPath: string,
  _options: KeyFileOptions = {},
): Promise<ConfigResult<string>> {
  return { ok: false, errors: [{ path: KEY_PATH, message: "not implemented yet" }] };
}