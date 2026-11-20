import { constants } from "node:fs";
import { open, type FileHandle } from "node:fs/promises";
import { homedir } from "node:os";
import { createNewFile, readPrivateFile, resolveHomePath } from "./files.js";
import type { ConfigResult } from "./result.js";

/** The host config key that names the file; every error is reported against it. */
const KEY_PATH = "github.private_key_path";

/** A GitHub App private key is under 2 KB; anything over 16 KB is not one, and is not read. */
const MAX_KEY_FILE_SIZE = 16_384;

/** The first line of a PEM private key, in the PKCS#1 form GitHub issues or the PKCS#8 form. */
const PEM_PRIVATE_KEY = /^-----BEGIN (RSA )?PRIVATE KEY-----$/m;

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
  const path = resolveHomePath(configuredPath, options.home ?? homedir());
  if (path === undefined) {
    return fail(`"${configuredPath}" must be an absolute path or start with ~/`);
  }

  // process.getuid does not exist on Windows, hence the ?.
  const read = await readPrivateFile(path, "a private key", MAX_KEY_FILE_SIZE, options.uid ?? process.getuid?.());
  if (!read.ok) {
    return fail(read.message);
  }
  if (!PEM_PRIVATE_KEY.test(read.text)) {
    return fail(`${path} does not contain a PEM private key (a public key or certificate is not enough)`);
  }
  return { ok: true, value: read.text };

}

/**
 * Saves a new private key at the configured path, for `greenwright init`.
 * Never throws: every outcome is a ConfigResult with the resolved path.
 */

/**
 * Saves a new private key at the configured path, for `greenwright init`.
 * Never throws: every outcome is a ConfigResult with the resolved path.
 */
export async function writeNewPrivateKey(
  configuredPath: string,
  pem: string,
  options: KeyFileOptions = {},
): Promise<ConfigResult<string>> {
  const path = resolveHomePath(configuredPath, options.home ?? homedir());
  if (path === undefined) {
    return fail(`"${configuredPath}" must be an absolute path or start with ~/`);
  }

  // Only ever write something readPrivateKey will accept.
  if (!PEM_PRIVATE_KEY.test(pem) || Buffer.byteLength(pem) > MAX_KEY_FILE_SIZE) {
    return fail(`refusing to write ${path}: the content is not a PEM private key`);
  }

  const error = await createNewFile(path, pem, 0o600, "a private key");
  return error === undefined ? { ok: true, value: path } : fail(error);

}