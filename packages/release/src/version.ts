// The version a release is published as, read from its tag. The tag is the
// only place a version is written: nothing in the repository is bumped, so a
// release can never publish a version that differs from what was signed.

/** A version, or why the tag cannot be one. */
export type VersionResult = { readonly ok: true; readonly version: string; readonly prerelease: boolean } | { readonly ok: false; readonly error: string };

/** A number without leading zeros, as semantic versioning requires. */
const NUMBER = "(?:0|[1-9][0-9]*)";
/** One prerelease identifier: a number without leading zeros, or letters, digits and dashes. */
const IDENTIFIER = `(?:${NUMBER}|[0-9]*[A-Za-z-][0-9A-Za-z-]*)`;
/**
 * "v" and a semantic version, with an optional prerelease part. Build
 * metadata ("+build.5") is refused: npm ignores it, so two tags could
 * publish one version. `$` without the m flag still matches before a final
 * line break, so the end is written as (?![\s\S]) instead.
 */
const TAG = new RegExp(`^v(${NUMBER}\\.${NUMBER}\\.${NUMBER}(?:-(${IDENTIFIER}(?:\\.${IDENTIFIER})*))?)(?![\\s\\S])`);

/**
 * The version of the tag `tag` ("v0.26.0" gives "0.26.0"), and whether it is
 * a prerelease ("v1.0.0-rc.1"). Never throws.
 */
export function releaseVersion(tag: string): VersionResult {
  const match = TAG.exec(tag);
  if (match === null || match[1] === undefined) {
    return {
      ok: false,
      error: `${JSON.stringify(tag)} is not a release tag: expected v<major>.<minor>.<patch>, optionally with a prerelease part such as v1.0.0-rc.1`,
    };
  }
  return { ok: true, version: match[1], prerelease: match[2] !== undefined };
}
