// The last step of the manifest flow: trading GitHub's one-time code for the new App.
import { z } from "zod";
import { MANIFEST_CODE } from "./callback.js";
import type { Result } from "./result.js";

/**
 * What Greenwright keeps from GitHub's answer. GitHub sends more (a client
 * secret, permissions, timestamps); zod drops every field not listed here.
 */
const CreatedAppSchema = z.object({
  id: z.number().int().positive(),
  slug: z.string().min(1),
  name: z.string().min(1),
  html_url: z.url(),
  owner: z.object({ login: z.string().min(1) }),
  pem: z.string().regex(/^-----BEGIN (RSA )?PRIVATE KEY-----$/m),
  webhook_secret: z.string().nullable(),
});

/** The new App, as Greenwright needs it. */
export type CreatedApp = z.infer<typeof CreatedAppSchema>;

/**
 * Trades the one-time code from GitHub's callback for the new App's details.
 * `fetchImpl` is the HTTP client; tests pass a fake one, so they never call GitHub.
 */
/** GitHub's REST API. */
const API = "https://api.github.com";

/** How long to wait for GitHub before giving up. */
const REQUEST_TIMEOUT_MS = 30_000;

/**
 * Trades the one-time code from GitHub's callback for the new App's details.
 * `fetchImpl` is the HTTP client; tests pass a fake one, so they never call GitHub.
 * Errors never repeat GitHub's answer: it can contain the private key.
 */
export async function exchangeCode(code: string, fetchImpl: typeof fetch = fetch): Promise<Result<CreatedApp>> {
  // The code becomes part of the URL path. checkCallback already validated it,
  // and this function checks again, because it is public and must be safe on
  // its own. (encodeURIComponent would not be enough: it leaves "." alone, so
  // a code of ".." would still turn the path into /app-manifests/../conversions.)
  if (!MANIFEST_CODE.test(code)) {
    return { ok: false, error: "that is not a valid code from GitHub's callback" };
  }

  let response: Response;
  try {
    response = await fetchImpl(`${API}/app-manifests/${code}/conversions`, {
      method: "POST",
      headers: {
        Accept: "application/vnd.github+json",
        "X-GitHub-Api-Version": "2022-11-28",
        "User-Agent": "greenwright",
      },
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
    });
  } catch (error) {
    return { ok: false, error: `could not reach GitHub: ${error instanceof Error ? error.message : String(error)}` };
  }

  if (response.status !== 201) {
    return {
      ok: false,
      error: `GitHub refused the code (HTTP ${response.status}). Codes work once and expire after an hour; run greenwright init again.`,
    };
  }

  let body: unknown;
  try {
    body = await response.json();
  } catch {
    return { ok: false, error: "GitHub's answer was not valid JSON" };
  }

  const parsed = CreatedAppSchema.safeParse(body);
  if (!parsed.success) {
    return { ok: false, error: "GitHub's answer did not contain a complete App (id, slug and private key)" };
  }
  return { ok: true, value: parsed.data };
}