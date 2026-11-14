// Files Greenwright keeps in the user's home directory: resolving their paths
// and creating them safely. Shared by the private key and the host config.
import { mkdir, open, unlink, type FileHandle } from "node:fs/promises";
import { dirname, isAbsolute, join } from "node:path";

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