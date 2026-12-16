// Greenwright's own directory, ~/.greenwright, holds the App's private key,
// the host config and the store. The files are created private (Steps 8, 9
// and 12), but a file is only as safe as its directory: someone who can write
// to the directory can delete the key and put their own file in its place.
import { lstat } from "node:fs/promises";
import { homedir } from "node:os";
import { resolveHomePath } from "./files.js";
import { checkWindowsPrivate } from "@greenwright/platform";

/** Where Greenwright keeps its files. */
export const DEFAULT_GREENWRIGHT_DIRECTORY = "~/.greenwright";

/** Something a check found: an error makes the setup unsafe; a warning is worth fixing. */
export interface Finding {
  readonly level: "error" | "warning";
  readonly message: string;
}

/** Lets tests say who "~" and "the owner" are; the defaults are the current user. */
export interface DirectoryOptions {
  readonly home?: string;
  readonly uid?: number;
}

/**
 * Checks that the directory exists, is a real directory, belongs to the
 * current user, and is closed to others. Returns what it found; an empty
 * list means all is well. Never throws.
 */
export async function checkPrivateDirectory(configured: string, options: DirectoryOptions = {}): Promise<readonly Finding[]> {
  const path = resolveHomePath(configured, options.home ?? homedir());
  if (path === undefined) {
    return [error(`"${configured}" must be an absolute path or start with ~/`)];
  }

  let stats;
  try {
    // lstat, not stat: a symbolic link is reported as itself, not followed.
    stats = await lstat(path);
  } catch (failure) {
    const code = (failure as NodeJS.ErrnoException).code;
    return [
      error(code === "ENOENT" ? `${configured} does not exist; run greenwright init first` : `cannot look at ${configured} (${code ?? "unknown error"})`),
    ];
  }

  if (stats.isSymbolicLink()) {
    return [error(`${configured} is a symbolic link; Greenwright keeps its key only in a real directory`)];
  }
  if (!stats.isDirectory()) {
    return [error(`${configured} is not a directory`)];
  }
  // On Windows, "closed to others" is the directory's access control list.
  if (process.platform === "win32") {
    const privacy = await checkWindowsPrivate(path, "directory");
    return privacy.ok ? [] : [error(privacy.message)];
  }
  const findings: Finding[] = [];
  const uid = options.uid ?? process.getuid?.();
  if (uid !== undefined && stats.uid !== uid) {
    findings.push(error(`${configured} belongs to another user`));
  }
  const mode = (stats.mode & 0o777).toString(8);
  if ((stats.mode & 0o022) !== 0) {
    findings.push(error(`${configured} can be changed by other users (mode ${mode}); fix it with: chmod 700 ${path}`));
  } else if ((stats.mode & 0o055) !== 0) {
    findings.push(warning(`${configured} can be listed by other users (mode ${mode}); keep it private with: chmod 700 ${path}`));
  }
  return findings;
}

function error(message: string): Finding {
  return { level: "error", message };
}

function warning(message: string): Finding {
  return { level: "warning", message };
}
