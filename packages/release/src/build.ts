// Builds the published package, greenwright, from the workspace (ADR-0021):
// every package's code as JavaScript under lib/<package>/, with its files
// next to it, one command in bin/, and the manifest.

/** What to build, and where. */
export interface BuildOptions {
  /** The workspace's root: the folder that holds packages/, README.md and LICENSE. */
  readonly root: string;
  /** A folder that does not exist yet, or is empty: the package is built there. */
  readonly out: string;
  /** The version to publish, from releaseVersion. */
  readonly version: string;
}

/** How many files were written, or why the package could not be built. */
export type BuildResult = { readonly ok: true; readonly files: number } | { readonly ok: false; readonly error: string };

/**
 * Builds the package into `options.out`. Never throws.
 *
 * Stub: builds nothing.
 */
export async function buildPackage(options: BuildOptions): Promise<BuildResult> {
  void options;
  return { ok: false, error: "" };
}
