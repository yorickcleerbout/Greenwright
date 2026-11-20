// Files Greenwright keeps in the user's home directory: resolving their paths
// and creating them safely. Shared by the private key and the host config.
import { mkdir, open, unlink, type FileHandle } from "node:fs/promises";
import { dirname, isAbsolute, join } from "node:path";
import { constants } from "node:fs";

/**
 * Turns a configured path into an absolute one. "~/" means the home
 * directory. Relative paths are refused (undefined): they would depend on the
 * directory Greenwright happens to be started from (a shell, or a service).
 */
export function resolveHomePath(configured: string, home: string): string | undefined {
  if (configured.startsWith("~/")) {
    return join(home, configured.slice(2));
  }
  if (isAbsolute(configured)) {
    return configured;
  }
  return undefined;
}

/**
 * Creates a new file with `content`, readable only as `mode` allows. Never
 * replaces anything: returns an error message, or undefined once the file
 * exists, complete and on disk. `what` names the file in messages.
 */
export async function createNewFile(path: string, content: string, mode: number, what: string): Promise<string | undefined> {
  try {
    // The directory (usually ~/.greenwright) is created for its owner only, if
    // it does not exist yet. An existing directory is left as it is.
    await mkdir(dirname(path), { recursive: true, mode: 0o700 });
  } catch (error) {
    return describeOpenError(dirname(path), error);
  }

  let handle: FileHandle;
  try {
    // "wx": create the file, and fail if anything at all already exists at
    // that path: a file, or a symbolic link, even one that points nowhere.
    // The mode is applied while the file is created, so the file never
    // exists with looser permissions, not even for a moment.
    handle = await open(path, "wx", mode);
  } catch (error) {
    const code = error instanceof Error && "code" in error ? error.code : undefined;
    if (code === "EEXIST") {
      return `${path} already exists; Greenwright never overwrites ${what} (move the old one away first)`;
    }
    return describeOpenError(path, error);
  }

  try {
    await handle.writeFile(content, { encoding: "utf8" });
    // Make sure the content is really on disk before reporting success.
    await handle.sync();
  } catch (error) {
    // A half-written file is worse than none: remove it, then report the failure.
    await handle.close();
    await unlink(path).catch(() => {});
    return `could not write ${path}: ${error instanceof Error ? error.message : String(error)}`;
  }
  await handle.close();
  return undefined;
}

/** Turns a failed file operation into a message a maintainer can act on. */
export function describeOpenError(path: string, error: unknown): string {
  const code = error instanceof Error && "code" in error ? error.code : undefined;
  if (code === "ENOENT") {
    return `${path} does not exist`;
  }
  if (code === "ELOOP") {
    return `${path} is a symbolic link; point github.private_key_path at the key file itself`;
  }
  return `cannot open ${path}: ${error instanceof Error ? error.message : String(error)}`;
}

/** What readPrivateFile found: the text, or what is wrong with the file. */
export type PrivateFileResult = { readonly ok: true; readonly text: string } | { readonly ok: false; readonly message: string };

/**
 * Reads a file that holds a secret, after checking that it is safe to use: a
 * regular file (not a symbolic link), owned by `uid`, readable by its owner
 * only, and at most `maxBytes` long. Every check uses the open file, never the
 * path again, so the file cannot be swapped in between. `what` names the
 * secret in messages, e.g. "a private key". Never throws.
 */
export async function readPrivateFile(path: string, what: string, maxBytes: number, uid: number | undefined): Promise<PrivateFileResult> {
  let handle: FileHandle;
  try {
    // O_NOFOLLOW: refuse to open the file at all if it is a symbolic link.
    // A link could point anywhere, and could be re-pointed after we checked it.
    handle = await open(path, constants.O_RDONLY | constants.O_NOFOLLOW);
  } catch (error) {
    const code = error instanceof Error && "code" in error ? error.code : undefined;
    return { ok: false, message: code === "ELOOP" ? `${path} is a symbolic link; point Greenwright at ${what} itself` : describeOpenError(path, error) };
  }

  try {
    // From here on, every check uses the open handle, never the path again.
    // Checking the path first and opening it afterwards would leave a gap in
    // which the file could be swapped for another one (a "TOCTOU" race:
    // time of check, time of use). A handle always refers to the file we checked.
    const stats = await handle.stat();
    if (!stats.isFile()) {
      return { ok: false, message: `${path} is not a regular file` };
    }
    if ((stats.mode & 0o077) !== 0) {
      const mode = (stats.mode & 0o777).toString(8);
      return { ok: false, message: `${path} can be read by other users (mode ${mode}); fix it with: chmod 600 ${path}` };
    }
    if (uid !== undefined && stats.uid !== uid) {
      return { ok: false, message: `${path} belongs to another user (uid ${stats.uid}), not to the user running Greenwright` };
    }
    if (stats.size > maxBytes) {
      return { ok: false, message: `${path} is larger than ${maxBytes} bytes, too large to be ${what}` };
    }
    return { ok: true, text: await handle.readFile({ encoding: "utf8" }) };
  } finally {
    // Runs whether we return early or not, so the file is always closed.
    await handle.close();
  }
}