// The two pieces of the browser step: where to send the manifest, and the page that sends it.
import type { GitHubAppManifest } from "./manifest.js";
import type { Result } from "./result.js";

/** Who will own the App: the signed-in user, or one of their organizations. */
export type AppOwner = { readonly kind: "user" } | { readonly kind: "organization"; readonly name: string };


/** GitHub's rules for account names: letters, digits and single hyphens, at most 39 characters. */
const GITHUB_LOGIN = /^[A-Za-z0-9](?:[A-Za-z0-9]|-(?=[A-Za-z0-9])){0,38}$/;

/** Whether `name` follows GitHub's rules for user and organization names. */
export function isGitHubLogin(name: string): boolean {
  return GITHUB_LOGIN.test(name);
}

/** GitHub's "new App from a manifest" address for the owner, with the state attached. */
export function registrationUrl(owner: AppOwner, state: string): Result<string> {
  // The organization name becomes part of the URL path, so only valid names get there:
  // a name like "../../evil" must never be able to change which page the browser opens.
  if (owner.kind === "organization" && !isGitHubLogin(owner.name)) {
    return { ok: false, error: `"${owner.name}" is not a valid GitHub organization name` };
  }

  const path = owner.kind === "user" ? "/settings/apps/new" : `/organizations/${owner.name}/settings/apps/new`;
  const url = new URL(path, "https://github.com");
  // searchParams encodes the value, so whatever the state contains stays inside it.
  url.searchParams.set("state", state);
  return { ok: true, value: url.toString() };
}


/**
 * The local page that sends the manifest to GitHub when the user clicks its button.
 * It contains no JavaScript at all: a plain form is all the manifest flow needs.
 */
export function registrationPage(manifest: GitHubAppManifest, actionUrl: string): string {
  return [
    "<!doctype html>",
    '<html lang="en">',
    '<head><meta charset="utf-8"><title>Create your Greenwright GitHub App</title></head>',
    "<body>",
    "<h1>Create your Greenwright GitHub App</h1>",
    "<p>GitHub shows you the App's name and permissions before anything is created.</p>",
    `<form action="${escapeHtml(actionUrl)}" method="post">`,
    `<input type="hidden" name="manifest" value="${escapeHtml(JSON.stringify(manifest))}">`,
    '<button type="submit">Continue on GitHub</button>',
    "</form>",
    "</body>",
    "</html>",
  ].join("\n");
}

/** The pages' one stylesheet, allowed by the Content-Security-Policy by its hash. */
export const REGISTRATION_STYLE = "";
/** The hash of REGISTRATION_STYLE as the Content-Security-Policy names it: "sha256-<base64>". */
export const REGISTRATION_STYLE_HASH = "";

/** The page shown once the App exists. */
export function registrationDonePage(): string {
  return "";
}

/** The page shown for a callback Greenwright refused, with the reason. */
export function registrationRefusedPage(reason: string): string {
  void reason;
  return "";
}

/**
 * Makes text safe to place inside an HTML attribute value. Without it, a
 * quote in the text would end the attribute early, and whatever followed
 * would be read as HTML (the classic cross-site scripting bug).
 */
function escapeHtml(text: string): string {
  return text
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#39;");
}