// The version a release is published as, read from its tag. The tag is the
// only place a version is written: nothing in the repository is bumped, so a
// release can never publish a version that differs from what was signed.

/** A version, or why the tag cannot be one. */
export type VersionResult = { readonly ok: true; readonly version: string; readonly prerelease: boolean } | { readonly ok: false; readonly error: string };

/**
 * The version of the tag `tag` ("v0.26.0" gives "0.26.0"), and whether it is
 * a prerelease ("v1.0.0-rc.1"). Never throws.
 *
 * Stub: refuses every tag.
 */
export function releaseVersion(tag: string): VersionResult {
  void tag;
  return { ok: false, error: "" };
}
