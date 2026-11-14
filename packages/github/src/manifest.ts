// The GitHub App manifest: everything GitHub needs to create a user's own Greenwright App.
// https://docs.github.com/en/apps/sharing-github-apps/registering-a-github-app-from-a-manifest

/** The project's homepage, shown on the App's GitHub page. */
export const GREENWRIGHT_HOMEPAGE = "https://github.com/GreenWright/greenwright";

/**
 * The permissions from Section 9.2 of the architecture. Deliberately absent:
 * "workflows" (so GitHub itself rejects changes to CI files) and
 * "administration" (Greenwright never changes repository settings).
 */
export const APP_PERMISSIONS = {
  contents: "write",
  issues: "write",
  pull_requests: "write",
  checks: "write",
  metadata: "read",
} as const;

/** The events Greenwright subscribes to, for when webhooks are switched on later. */
export const APP_EVENTS = [
  "issues",
  "issue_comment",
  "pull_request",
  "pull_request_review",
  "pull_request_review_comment",
  "check_run",
] as const;

/** The manifest fields Greenwright sends, in GitHub's own (snake_case) names. */
export interface GitHubAppManifest {
  readonly name: string;
  readonly url: string;
  readonly description: string;
  readonly public: boolean;
  readonly redirect_url: string;
  readonly hook_attributes: { readonly url: string; readonly active: boolean };
  readonly default_permissions: typeof APP_PERMISSIONS;
  readonly default_events: typeof APP_EVENTS;
}

/**
 * The manifest for a user's own Greenwright App.
 *
 * Stub: an empty manifest.
 */
export function buildManifest(_name: string, _callbackPort: number): GitHubAppManifest {
  return {
    name: "",
    url: "",
    description: "",
    public: true,
    redirect_url: "",
    hook_attributes: { url: "", active: true },
    default_permissions: APP_PERMISSIONS,
    default_events: APP_EVENTS,
  };
}