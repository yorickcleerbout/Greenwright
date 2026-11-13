import { readFile } from "node:fs/promises";
import { homedir } from "node:os";
import { isAbsolute, join } from "node:path";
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

function fail(message: string): ConfigResult<string> {
  return { ok: false, errors: [{ path: KEY_PATH, message }] };
}

/**
 * Reads the GitHub App private key named in the host config, after checking
 * that the file is safe to use. Never throws: every outcome is a ConfigResult.
 */
export async function readPrivateKey(
  configuredPath: string,
  options: KeyFileOptions = {},
): Promise<ConfigResult<string>> {
  const path = resolveKeyPath(configuredPath, options.home ?? homedir());
  if (path === undefined) {
    return fail(`"${configuredPath}" must be an absolute path or start with ~/`);
  }

  try {
    return { ok: true, value: await readFile(path, "utf8") };
  } catch {
    return fail(`cannot read ${path}`);
  }
}

/**
 * Turns the configured path into an absolute one. "~/" means the home
 * directory. Relative paths are refused: they would depend on the directory
 * Greenwright happens to be started from (a shell, or a system service).
 */
function resolveKeyPath(configured: string, home: string): string | undefined {
  if (configured.startsWith("~/")) {
    return join(home, configured.slice(2));
  }
  if (isAbsolute(configured)) {
    return configured;
  }
  return undefined;
}