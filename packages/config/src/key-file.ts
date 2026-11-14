import { constants } from "node:fs";
import { mkdir, open, unlink, type FileHandle } from "node:fs/promises";
import { homedir } from "node:os";
import { dirname, isAbsolute, join } from "node:path";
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
  const path = resolveKeyPath(configuredPath, options.home ?? homedir());
  if (path === undefined) {
    return fail(`"${configuredPath}" must be an absolute path or start with ~/`);
  }

   let handle: FileHandle;
  try {
        // O_NOFOLLOW: refuse to open the file at all if it is a symbolic link.
    // A link could point anywhere, and could be re-pointed after we checked it.
    handle = await open(path, constants.O_RDONLY | constants.O_NOFOLLOW);
  } catch (error) {
    return fail(describeOpenError(path, error));
  }

  try {
    // From here on, every check uses the open handle, never the path again.
    // Checking the path first and opening it afterwards would leave a gap in
    // which the file could be swapped for another one (a "TOCTOU" race:
    // time of check, time of use). A handle always refers to the file we checked.
    const stats = await handle.stat();
    if (!stats.isFile()) {
      return fail(`${path} is not a regular file`);
    }

    if ((stats.mode & 0o077) !== 0) {
      const mode = (stats.mode & 0o777).toString(8);
      return fail(`${path} can be read by other users (mode ${mode}); fix it with: chmod 600 ${path}`);
    }

    // process.getuid does not exist on Windows, hence the ?.
    const owner = options.uid ?? process.getuid?.();
    if (owner !== undefined && stats.uid !== owner) {
      return fail(`${path} belongs to another user (uid ${stats.uid}), not to the user running Greenwright`);
    }

        if (stats.size > MAX_KEY_FILE_SIZE) {
      return fail(`${path} is larger than ${MAX_KEY_FILE_SIZE} bytes, too large to be a private key`);
    }

    const text = await handle.readFile({ encoding: "utf8" });
    if (!PEM_PRIVATE_KEY.test(text)) {
      return fail(`${path} does not contain a PEM private key (a public key or certificate is not enough)`);
    }
    return { ok: true, value: text };
  } finally {
    // Runs whether we return early or not, so the file is always closed.
    await handle.close();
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


/** Turns a failed open() into a message a maintainer can act on. */
function describeOpenError(path: string, error: unknown): string {
  const code = error instanceof Error && "code" in error ? error.code : undefined;
  if (code === "ENOENT") {
    return `${path} does not exist`;
  }
  if (code === "ELOOP") {
    return `${path} is a symbolic link; point github.private_key_path at the key file itself`;
  }
  return `cannot open ${path}: ${error instanceof Error ? error.message : String(error)}`;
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
  const path = resolveKeyPath(configuredPath, options.home ?? homedir());
  if (path === undefined) {
    return fail(`"${configuredPath}" must be an absolute path or start with ~/`);
  }

  // Only ever write something readPrivateKey will accept.
  if (!PEM_PRIVATE_KEY.test(pem) || Buffer.byteLength(pem) > MAX_KEY_FILE_SIZE) {
    return fail(`refusing to write ${path}: the content is not a PEM private key`);
  }

  try {
    // The directory (usually ~/.greenwright) is created for its owner only, if
    // it does not exist yet. An existing directory is left as it is.
    await mkdir(dirname(path), { recursive: true, mode: 0o700 });
  } catch (error) {
    return fail(describeOpenError(dirname(path), error));
  }

  let handle: FileHandle;
  try {
    // "wx": create the file, and fail if anything at all already exists at
    // that path: a key, any other file, or a symbolic link, even one that
    // points nowhere. The mode is applied while the file is created, so the
    // key never exists with looser permissions, not even for a moment.
    handle = await open(path, "wx", 0o600);
  } catch (error) {
    const code = error instanceof Error && "code" in error ? error.code : undefined;
    if (code === "EEXIST") {
      return fail(`${path} already exists; Greenwright never overwrites a private key (move the old one away first)`);
    }
    return fail(describeOpenError(path, error));
  }

  try {
    await handle.writeFile(pem, { encoding: "utf8" });
    // Make sure the key is really on disk before reporting success.
    await handle.sync();
  } catch (error) {
    // A half-written key is worse than none: remove it, then report the failure.
    await handle.close();
    await unlink(path).catch(() => {});
    return fail(`could not write ${path}: ${error instanceof Error ? error.message : String(error)}`);
  }
  await handle.close();
  return { ok: true, value: path };
}