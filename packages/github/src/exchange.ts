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
export async function exchangeCode(code: string, fetchImpl: typeof fetch = fetch): Promise<Result<CreatedApp>> {
  const response = await fetchImpl(`https://api.github.com/app-manifests/${code}/conversions`, {
    method: "POST",
    headers: {
      Accept: "application/vnd.github+json",
      "X-GitHub-Api-Version": "2022-11-28",
      "User-Agent": "greenwright",
    },
  });
  const parsed = CreatedAppSchema.safeParse(await response.json());
  if (!parsed.success) {
    return { ok: false, error: "GitHub's answer did not contain a complete App" };
  }
  return { ok: true, value: parsed.data };
}