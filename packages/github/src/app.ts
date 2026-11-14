// "Which App am I?": GET /app, authenticated with the App's JWT. The first
// call that proves the App ID, the private key and the clock all agree.
import { z } from "zod";
import { callGitHub } from "./api.js";
import type { Result } from "./result.js";

/** What Greenwright keeps from GET /app; GitHub sends more, which is dropped. */
const AppSchema = z.object({
  id: z.number().int().positive(),
  slug: z.string().min(1),
  name: z.string().min(1),
  html_url: z.url(),
  owner: z.object({ login: z.string().min(1) }),
  installations_count: z.number().int().nonnegative().optional(),
});

/** The App, as GitHub describes it. */
export type AppInfo = z.infer<typeof AppSchema>;

/**
 * Asks GitHub which App the JWT belongs to.
 *
 * Stub: refuses.
 */
export async function getApp(_jwt: string, _fetchImpl: typeof fetch = fetch): Promise<Result<AppInfo>> {
  return { ok: false, error: "not implemented yet" };
}