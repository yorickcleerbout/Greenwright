// The two pieces of the browser step: where to send the manifest, and the page that sends it.
import type { GitHubAppManifest } from "./manifest.js";
import type { Result } from "./result.js";

/** Who will own the App: the signed-in user, or one of their organizations. */
export type AppOwner = { readonly kind: "user" } | { readonly kind: "organization"; readonly name: string };

/**
 * GitHub's "new App from a manifest" address for the owner, with the state attached.
 *
 * Stub: refuses every owner.
 */
export function registrationUrl(_owner: AppOwner, _state: string): Result<string> {
  return { ok: false, error: "not implemented yet" };
}