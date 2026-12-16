// The last step of the manifest flow: trading GitHub's one-time code for the new App.
import { z } from "zod";
import { MANIFEST_CODE } from "./callback.js";
import type { Result } from "./result.js";
import { callGitHub } from "./api.js";

/**
 * What Greenwright keeps from GitHub's answer. GitHub sends more (a client
 * secret, permissions, timestamps); zod drops every field not listed here.
 * The client ID names the App in its JWTs, as GitHub recommends.
 */
const CreatedAppSchema = z.object({
  id: z.number().int().positive(),
  slug: z.string().min(1),
  name: z.string().min(1),
  html_url: z.url(),
  owner: z.object({ login: z.string().min(1) }),
  pem: z.string().regex(/^-----BEGIN (RSA )?PRIVATE KEY-----$/m),
  webhook_secret: z.string().nullable(),
  client_id: z.string().regex(/^Iv[A-Za-z0-9.-]{2,62}$/),
});

/** The new App, as Greenwright needs it. */
export type CreatedApp = z.infer<typeof CreatedAppSchema>;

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

  const response = await callGitHub(fetchImpl, { method: "POST", path: `/app-manifests/${code}/conversions` });
  if (!response.ok) {
    return response;
  }
  if (response.value.status !== 201) {
    return {
      ok: false,
      error: `GitHub refused the code (HTTP ${response.value.status}). Codes work once and expire after an hour; run greenwright init again.`,
    };
  }

  const parsed = CreatedAppSchema.safeParse(response.value.body);
  if (!parsed.success) {
    return { ok: false, error: "GitHub's answer did not contain a complete App (id, slug and private key)" };
  }
  return { ok: true, value: parsed.data };
}
