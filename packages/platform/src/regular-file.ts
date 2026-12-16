// Reading a file that something else may have written, such as a report the
// tests left in /outputs or a config file in a cloned repository: only a
// regular file is read, never a link that points at one of the host's files,
// and never one swapped in between a check and the read. So the file is
// opened first and everything is checked on what was opened: on Linux and
// macOS O_NOFOLLOW refuses a link at the open; on Windows, which has no such
// flag, the path is looked at after the open, and must still name the very
// file that was opened (same volume and file id) and not be a link.
import { constants } from "node:fs";
import { lstat, open, type FileHandle } from "node:fs/promises";

/** What reading a file that must be a regular one found. */
export type RegularFileRead =
  | { readonly kind: "read"; readonly text: string }
  | { readonly kind: "missing" }
  | { readonly kind: "not-regular" }
  | { readonly kind: "too-large"; readonly size: number }
  | { readonly kind: "error"; readonly message: string };

/** The error code of a failed file system call, if it has one. */
const codeOf = (error: unknown): string | undefined => (error instanceof Error && "code" in error ? String(error.code) : undefined);

/**
 * The text of `path` (UTF-8) when it is a regular file of at most `maxBytes`;
 * otherwise what it is instead. A link is "not-regular", unread. Never throws.
 */
export async function readRegularFile(path: string, maxBytes: number): Promise<RegularFileRead> {
  let handle: FileHandle;
  try {
    // O_NOFOLLOW is undefined on Windows; there the check after the open does its work.
    handle = await open(path, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0));
  } catch (error) {
    const code = codeOf(error);
    if (code === "ENOENT" || code === "ENOTDIR") return { kind: "missing" };
    // ELOOP: a link refused by O_NOFOLLOW; EISDIR: Windows refuses to open a folder.
    if (code === "ELOOP" || code === "EISDIR") return { kind: "not-regular" };
    return { kind: "error", message: error instanceof Error ? error.message : String(error) };
  }
  try {
    const opened = await handle.stat({ bigint: true });
    if (!opened.isFile()) {
      return { kind: "not-regular" };
    }
    if (constants.O_NOFOLLOW === undefined) {
      const named = await lstat(path, { bigint: true }).catch(() => undefined);
      if (named === undefined || named.isSymbolicLink() || named.dev !== opened.dev || named.ino !== opened.ino) {
        return { kind: "not-regular" };
      }
    }
    if (opened.size > BigInt(maxBytes)) {
      return { kind: "too-large", size: Number(opened.size) };
    }
    const buffer = Buffer.alloc(Number(opened.size));
    const { bytesRead } = await handle.read(buffer, 0, buffer.length, 0);
    return { kind: "read", text: buffer.subarray(0, bytesRead).toString("utf8") };
  } catch (error) {
    return { kind: "error", message: error instanceof Error ? error.message : String(error) };
  } finally {
    await handle.close();
  }
}
