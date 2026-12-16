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

/** Asks GitHub which App the JWT belongs to. Never throws. */
export async function getApp(jwt: string, fetchImpl: typeof fetch = fetch): Promise<Result<AppInfo>> {
  const response = await callGitHub(fetchImpl, { method: "GET", path: "/app", token: jwt });
  if (!response.ok) {
    return response;
  }

  const { status, body } = response.value;
  if (status === 401) {
    // The three things that can make GitHub refuse an App JWT, in the order
    // they are most often wrong.
    return {
      ok: false,
      error:
        "GitHub did not accept the App's credentials (HTTP 401). Check that github.app_id matches the App's " +
        "settings page, that the private key belongs to that App, and that this machine's clock is correct.",
    };
  }

  if (status === 404) {
    // What GitHub answers when no App has the ID in the JWT's "iss" claim.
    return {
      ok: false,
      error: "GitHub knows no App with this ID (HTTP 404). Check github.app_id against the App's settings page.",
    };
  }

  if (status !== 200) {
    return { ok: false, error: `GitHub answered GET /app with HTTP ${status}` };
  }

  const parsed = AppSchema.safeParse(body);
  if (!parsed.success) {
    return { ok: false, error: "GitHub's answer to GET /app did not describe an App" };
  }
  return { ok: true, value: parsed.data };
}
