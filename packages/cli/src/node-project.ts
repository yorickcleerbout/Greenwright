// Which kind of Node.js project a workspace holds (ADR-0016): the package
// manager follows from the lockfile at the repository's root. Everything is
// read from the clone without following symbolic links, since the clone is
// someone else's: a link could point anywhere on the host.
import { lstat, readFile } from "node:fs/promises";
import { join } from "node:path";

/** The package managers Greenwright installs with, so far. */
export type PackageManager = "npm" | "pnpm" | "yarn";

/** A Node.js project Greenwright can install. */
export interface NodeProject {
  readonly manager: PackageManager;
  /** The only files the install sees, relative to the repository's root: the manifest and the lockfile. */
  readonly files: readonly string[];
  /** Whether package.json has a "test" script, which runs when the repository config names no test command. */
  readonly hasTestScript: boolean;
}

/** Each lockfile, and the package manager it belongs to. */
const LOCKFILES: readonly (readonly [string, PackageManager])[] = [
  ["package-lock.json", "npm"],
  ["pnpm-lock.yaml", "pnpm"],
  ["yarn.lock", "yarn"],
];

/** The largest manifest and lockfile read: far beyond any real one, and a bound on what is copied. */
const MAX_MANIFEST_BYTES = 1024 * 1024;
const MAX_LOCKFILE_BYTES = 32 * 1024 * 1024;

/**
 * The Node.js project in `workspace`, or why Greenwright cannot install it.
 *
 * Stub: finds nothing.
 */
export async function detectNodeProject(_workspace: string): Promise<{ readonly ok: true; readonly value: NodeProject } | { readonly ok: false; readonly error: string }> {
  return { ok: false, error: "not implemented yet" };
}