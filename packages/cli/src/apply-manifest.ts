// Applying a commit manifest to the run's workspace (ADR-0002, Section 6.1),
// so the verifier can run the tests on it and the builder's next phase can
// read it. The workspace is a clone of the repository, which its authors
// control, and the manifest comes from a model; both are untrusted. So the
// host writes only plain files, never through a link, and checks every path
// before it changes anything. What it changed can be undone exactly, for a
// commit the verifier refuses. No git runs here.
import type { Manifest } from "@greenwright/policy";

/** The manifest applied: what each file held before (undefined: it did not exist), and how to put it all back. */
export interface AppliedManifest {
  readonly before: ReadonlyMap<string, string | undefined>;
  undo(): Promise<void>;
}

export async function applyManifest(
  workspace: string,
  manifest: Manifest,
): Promise<{ readonly ok: true; readonly value: AppliedManifest } | { readonly ok: false; readonly error: string }> {
  return { ok: false, error: "not implemented" };
}
