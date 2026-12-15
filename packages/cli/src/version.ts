// Which Greenwright this is: `greenwright --version`, and the first thing to
// put in a bug report. The version lives in one place only, the published
// package's package.json, which the release writes from its signed tag
// (ADR-0021). Run from a clone, there is none: that says so instead.

/**
 * The line `greenwright --version` prints, from the text of the package.json
 * three folders above this file (`undefined` when there is none). In the
 * published package that is greenwright's own; in a clone, the workspace's,
 * which has no version.
 *
 * Stub: says nothing.
 */
export function versionLine(manifest: string | undefined): string {
  void manifest;
  return "";
}
