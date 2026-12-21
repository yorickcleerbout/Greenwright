// The published package's npm-shrinkwrap.json: npm's lockfile, shipped in
// the package. npm installs a package's own shrinkwrap exactly, so every
// `npm install -g greenwright` gets the very dependency tree CI tested,
// down to the last transitive package, checked against the integrity hash
// pnpm recorded. Without it, package.json pins only Greenwright's direct
// dependencies, and npm resolves theirs fresh on every install.
//
// It is written from pnpm's lockfile, not by running npm against the
// registry: what CI installed and tested is the source, and building the
// package then needs no network at all.
import { parseAllDocuments } from "yaml";

/** The published package's npm-shrinkwrap.json (npm's lockfile, version 3). */
export interface Shrinkwrap {
  readonly name: "greenwright";
  readonly version: string;
  readonly lockfileVersion: 3;
  readonly requires: true;
  readonly packages: Readonly<Record<string, ShrinkwrapEntry>>;
}

/** One package in it: the root (""), or one under node_modules. */
export interface ShrinkwrapEntry {
  readonly name?: string;
  readonly version: string;
  readonly resolved?: string;
  readonly integrity?: string;
  readonly dependencies?: Readonly<Record<string, string>>;
}

/** The shrinkwrap, or why there cannot be one. */
export type ShrinkwrapResult = { readonly ok: true; readonly shrinkwrap: Shrinkwrap } | { readonly ok: false; readonly error: string };

/** What the shrinkwrap reads of pnpm's lockfile (version 9). */
interface PnpmLockfile {
  readonly packages?: Readonly<Record<string, PnpmPackage>>;
  readonly snapshots?: Readonly<Record<string, PnpmSnapshot>>;
}

/** A package in pnpm's lockfile: where it came from. */
interface PnpmPackage {
  readonly resolution?: { readonly integrity?: unknown };
}

/** A package as pnpm installed it: what it needs. */
interface PnpmSnapshot {
  readonly dependencies?: Readonly<Record<string, string>>;
  readonly optionalDependencies?: Readonly<Record<string, string>>;
}

/** Where npm's registry serves a package's tarball. */
const REGISTRY = "https://registry.npmjs.org";

/**
 * The shrinkwrap for `version` of greenwright, whose package.json depends on
 * `dependencies` (each pinned exactly), from pnpm's `lockfile`: every package
 * an install gets, each once, at the top of node_modules, with the version
 * and integrity pnpm installed. Refused, rather than guessed, when the
 * lockfile lacks a package or its integrity, or when two versions of one
 * package would be needed (a nested tree, which this does not write).
 * Never throws.
 */
export function releaseShrinkwrap(version: string, dependencies: Readonly<Record<string, string>>, lockfile: string): ShrinkwrapResult {
  // From pnpm 11 on, the lockfile holds two YAML documents: pnpm's own
  // install, then the project's. Their packages are read together: only
  // those greenwright's dependencies lead to are taken.
  const packages: Record<string, PnpmPackage> = {};
  const snapshots: Record<string, PnpmSnapshot> = {};
  for (const document of parseAllDocuments(lockfile)) {
    if (!("errors" in document) || document.errors.length > 0) {
      const error = "errors" in document ? document.errors[0]?.message : "it is empty";
      return { ok: false, error: `pnpm's lockfile cannot be read: ${error ?? "it is not YAML"}` };
    }
    const part = (document.toJS() ?? {}) as PnpmLockfile;
    Object.assign(packages, part.packages ?? {});
    Object.assign(snapshots, part.snapshots ?? {});
  }
  const lock: PnpmLockfile = { packages, snapshots };

  // Each package an install gets, by name: its version, and what it needs.
  const placed = new Map<string, ShrinkwrapEntry>();
  const queue: [string, string, string][] = Object.entries(dependencies).map(([name, wanted]) => [name, wanted, "greenwright"]);
  for (let next = queue.shift(); next !== undefined; next = queue.shift()) {
    const [name, wanted, by] = next;
    const earlier = placed.get(name);
    if (earlier !== undefined) {
      if (earlier.version === wanted) continue;
      return { ok: false, error: `${name} is needed as ${earlier.version} and as ${wanted} (by ${by}); the shrinkwrap holds one version of each package` };
    }
    const key = `${name}@${wanted}`;
    const integrity = lock.packages?.[key]?.resolution?.integrity;
    if (typeof integrity !== "string" || integrity === "") {
      return { ok: false, error: `${key} (needed by ${by}) is not in pnpm's lockfile with an integrity hash; run pnpm install` };
    }
    const needs = needsOf(lock, key);
    const bare = name.startsWith("@") ? (name.split("/")[1] ?? name) : name;
    placed.set(name, {
      version: wanted,
      resolved: `${REGISTRY}/${name}/-/${bare}-${wanted}.tgz`,
      integrity,
      ...(Object.keys(needs).length === 0 ? {} : { dependencies: needs }),
    });
    for (const [needed, neededVersion] of Object.entries(needs)) {
      queue.push([needed, neededVersion, key]);
    }
  }

  // Sorted, as npm writes them, so the same lockfile gives the same bytes.
  const entries: Record<string, ShrinkwrapEntry> = { "": { name: "greenwright", version, dependencies: sorted(dependencies) } };
  for (const name of [...placed.keys()].sort()) {
    entries[`node_modules/${name}`] = placed.get(name) as ShrinkwrapEntry;
  }
  return { ok: true, shrinkwrap: { name: "greenwright", version, lockfileVersion: 3, requires: true, packages: entries } };
}

/**
 * What the package `key` (name@version) needs, by name and version. pnpm's
 * snapshots may add the peers a package was installed with to its key, as
 * "name@1.0.0(peer@2.0.0)", and to the versions it lists; those suffixes are
 * dropped, as npm's tree has no such distinction.
 */
function needsOf(lock: PnpmLockfile, key: string): Record<string, string> {
  const snapshots = lock.snapshots ?? {};
  const snapshot = snapshots[key] ?? Object.entries(snapshots).find(([candidate]) => candidate.startsWith(`${key}(`))?.[1];
  const needs = { ...(snapshot?.dependencies ?? {}), ...(snapshot?.optionalDependencies ?? {}) };
  return sorted(Object.fromEntries(Object.entries(needs).map(([name, wanted]) => [name, wanted.replace(/\(.*$/, "")])));
}

/** `record` with its keys in order. */
function sorted(record: Readonly<Record<string, string>>): Record<string, string> {
  return Object.fromEntries(Object.entries(record).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)));
}
