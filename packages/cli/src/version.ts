// Which Greenwright this is: `greenwright --version`, and the first thing to
// put in a bug report. The version lives in one place only, the published
// package's package.json, which the release writes from its signed tag
// (ADR-0021). Run from a clone, there is none: that says so instead.

/** A semantic version, as the release writes it: nothing else is ever printed as one. */
const VERSION = /^(?:0|[1-9]\d*)\.(?:0|[1-9]\d*)\.(?:0|[1-9]\d*)(?:-[0-9A-Za-z.-]+)?$/;
/** What a clone says: honest, and plainly not a version. */
const FROM_SOURCE = "greenwright (run from source, no version)";

/**
 * The line `greenwright --version` prints, from the text of the package.json
 * three folders above this file (`undefined` when there is none). In the
 * published package that is greenwright's own; in a clone, the workspace's,
 * which has no version. Never throws.
 */
export function versionLine(manifest: string | undefined): string {
  if (manifest === undefined) return FROM_SOURCE;
  let parsed: unknown;
  try {
    parsed = JSON.parse(manifest);
  } catch {
    return FROM_SOURCE;
  }
  if (typeof parsed !== "object" || parsed === null) return FROM_SOURCE;
  const { name, version } = parsed as { name?: unknown; version?: unknown };
  return name === "greenwright" && typeof version === "string" && VERSION.test(version) ? `greenwright ${version}` : FROM_SOURCE;
}
