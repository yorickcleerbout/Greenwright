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
 *
 * Stub: refuses every code.
 */
export async function exchangeCode(_code: string, _fetchImpl: typeof fetch = fetch): Promise<Result<CreatedApp>> {
  return { ok: false, error: "not implemented yet" };
}