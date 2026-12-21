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

export function releaseShrinkwrap(_version: string, _dependencies: Readonly<Record<string, string>>, _lockfile: string): ShrinkwrapResult {
  return { ok: false, error: "" };
}
