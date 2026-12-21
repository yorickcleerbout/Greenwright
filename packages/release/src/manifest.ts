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

/** One exact version: what pnpm's lockfile pins, written in package.json too. */
const EXACT_VERSION = /^(?:0|[1-9][0-9]*)\.(?:0|[1-9][0-9]*)\.(?:0|[1-9][0-9]*)(?:-[0-9A-Za-z.-]+)?$/;
/** A dependency on another workspace package: part of the published package itself. */
const WORKSPACE = "workspace:";
// npm provenance checks this against the repository that publishes: it must be the real one.
const REPOSITORY = "https://github.com/yorickcleerbout/Greenwright";

/**
 * The package.json for `version`, with every third-party dependency of
 * `packages`. Each must be pinned to one exact version, the same in every
 * package: the published package then installs what CI tested, and a new
 * release of a dependency reaches users only through a release of
 * Greenwright. Never throws.
 */
export function releaseManifest(version: string, packages: readonly WorkspacePackage[]): ManifestResult {
  // Each dependency's version, and the package that asked for it first (for the error).
  const found = new Map<string, { readonly version: string; readonly by: string }>();
  for (const workspacePackage of packages) {
    for (const [name, wanted] of Object.entries(workspacePackage.dependencies ?? {})) {
      if (wanted.startsWith(WORKSPACE)) continue;
      if (!EXACT_VERSION.test(wanted)) {
        return { ok: false, error: `${workspacePackage.name} depends on ${name} ${wanted}; a published dependency must be one exact version` };
      }
      const earlier = found.get(name);
      if (earlier !== undefined && earlier.version !== wanted) {
        return { ok: false, error: `${name} is ${earlier.version} in ${earlier.by} but ${wanted} in ${workspacePackage.name}; use one version everywhere` };
      }
      found.set(name, earlier ?? { version: wanted, by: workspacePackage.name });
    }
  }
  // Sorted, as npm writes them, so the manifest is the same however the packages were listed.
  const dependencies = Object.fromEntries([...found].sort(([a], [b]) => (a < b ? -1 : 1)).map(([name, { version: pinned }]) => [name, pinned]));

  return {
    ok: true,
    manifest: {
      name: "greenwright",
      version,
      description: "Turns labelled GitHub issues into reviewed, test-driven pull requests. Self-hosted; runs agents in rootless containers.",
      license: "Apache-2.0",
      type: "module",
      bin: { greenwright: "bin/greenwright.mjs" },
      engines: { node: ">=24" },
      repository: { type: "git", url: `git+${REPOSITORY}.git` },
      homepage: `${REPOSITORY}#readme`,
      bugs: { url: `${REPOSITORY}/issues` },
      keywords: ["github", "github-app", "ai", "agents", "tdd", "test-driven-development", "pull-requests", "automation"],
      // npm adds README.md, LICENSE and package.json itself; the shrinkwrap
      // must be named, or npm leaves it out of the package.
      files: ["bin", "lib", "npm-shrinkwrap.json"],
      dependencies,
    },
  };
}
