// The package.json of the published package, greenwright: one package with
// one command, whose dependencies are the workspace's own, pinned exactly.

/** What the manifest needs to know of one workspace package. */
export interface WorkspacePackage {
  readonly name: string;
  readonly dependencies?: Readonly<Record<string, string>>;
}

/** The published package's package.json. */
export interface ReleaseManifest {
  readonly name: "greenwright";
  readonly version: string;
  readonly description: string;
  readonly license: "Apache-2.0";
  readonly type: "module";
  readonly bin: { readonly greenwright: string };
  readonly engines: { readonly node: string };
  readonly repository: { readonly type: "git"; readonly url: string };
  readonly homepage: string;
  readonly bugs: { readonly url: string };
  readonly keywords: readonly string[];
  readonly files: readonly string[];
  readonly dependencies: Readonly<Record<string, string>>;
}

/** The manifest, or why there cannot be one. */
export type ManifestResult = { readonly ok: true; readonly manifest: ReleaseManifest } | { readonly ok: false; readonly error: string };

/**
 * The package.json for `version`, with every third-party dependency of
 * `packages`. Never throws.
 *
 * Stub: refuses every workspace.
 */
export function releaseManifest(version: string, packages: readonly WorkspacePackage[]): ManifestResult {
  void version;
  void packages;
  return { ok: false, error: "" };
}
