// Greenwright's own directory, ~/.greenwright, holds the App's private key,
// the host config and the store. The files are created private (Steps 8, 9
// and 12), but a file is only as safe as its directory: someone who can write
// to the directory can delete the key and put their own file in its place.
import { lstat } from "node:fs/promises";
import { homedir } from "node:os";
import { resolveHomePath } from "./files.js";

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
 * current user, and is closed to others.
 *
 * Stub: finds nothing wrong.
 */
export async function checkPrivateDirectory(_configured: string, _options: DirectoryOptions = {}): Promise<readonly Finding[]> {
  return [];
}