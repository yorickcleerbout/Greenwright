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

/** What is at `path`: nothing, a regular file of at most `maxBytes`, or something Greenwright will not read. */
async function fileAt(path: string, maxBytes: number): Promise<"missing" | "file" | "link" | "other" | "too large"> {
  try {
    const stats = await lstat(path);
    if (stats.isSymbolicLink()) return "link";
    if (!stats.isFile()) return "other";
    return stats.size > maxBytes ? "too large" : "file";
  } catch {
    return "missing";
  }
}

/** The Node.js project in `workspace`, or why Greenwright cannot install it. Never throws. */
export async function detectNodeProject(
  workspace: string,
): Promise<{ readonly ok: true; readonly value: NodeProject } | { readonly ok: false; readonly error: string }> {
  const manifest = await fileAt(join(workspace, "package.json"), MAX_MANIFEST_BYTES);
  if (manifest === "missing") {
    return { ok: false, error: "there is no package.json at the repository's root: Greenwright serves Node.js repositories so far" };
  }
  if (manifest !== "file") {
    return { ok: false, error: `package.json at the repository's root is ${describe(manifest)}` };
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(await readFile(join(workspace, "package.json"), "utf8"));
  } catch {
    return { ok: false, error: "package.json is not valid JSON" };
  }
  if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) {
    return { ok: false, error: "package.json is not a JSON object" };
  }
  const packageJson = parsed as Record<string, unknown>;
  // A workspace (monorepo) needs every package's manifest for its install;
  // the install sees the root's manifest only, so far.
  if (packageJson.workspaces !== undefined || (await fileAt(join(workspace, "pnpm-workspace.yaml"), MAX_MANIFEST_BYTES)) !== "missing") {
    return { ok: false, error: "the repository is a workspace of several packages (a monorepo), which Greenwright does not install yet" };
  }

  const found: (readonly [string, PackageManager])[] = [];
  for (const [file, manager] of LOCKFILES) {
    const lockfile = await fileAt(join(workspace, file), MAX_LOCKFILE_BYTES);
    if (lockfile === "missing") continue;
    if (lockfile !== "file") {
      return { ok: false, error: `${file} at the repository's root is ${describe(lockfile)}` };
    }
    found.push([file, manager]);
  }
  if (found.length === 0) {
    return { ok: false, error: "there is no lockfile (package-lock.json, pnpm-lock.yaml or yarn.lock): an install without one can differ from run to run" };
  }
  if (found.length > 1) {
    return { ok: false, error: `there is more than one lockfile (${found.map(([file]) => file).join(", ")}), so which package manager to use is unclear` };
  }
  const [lockfile, manager] = found[0] ?? ["", "npm"];
  // Yarn 2 and later work differently (Plug'n'Play, their own release in the repository).
  if (manager === "yarn" && (await fileAt(join(workspace, ".yarnrc.yml"), MAX_MANIFEST_BYTES)) !== "missing") {
    return { ok: false, error: "the repository uses Yarn 2 or later, which Greenwright does not install yet (Yarn 1 is supported)" };
  }

  const scripts = packageJson.scripts;
  const hasTestScript = typeof scripts === "object" && scripts !== null && typeof (scripts as Record<string, unknown>).test === "string";
  return { ok: true, value: { manager, files: ["package.json", lockfile], hasTestScript } };
}

/** How a path that is not a plain file is described. */
function describe(kind: "link" | "other" | "too large"): string {
  return { link: "a symbolic link, which Greenwright does not follow", other: "not a regular file", "too large": "too large to be read" }[kind];
}
