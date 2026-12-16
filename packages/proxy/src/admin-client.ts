// Greenwright's side of the model proxy's admin server: hand out run tokens,
// read a run's usage, end a run. Only the host talks to the admin server.
import type { Usage } from "./budget.js";
import type { Grant } from "./run-tokens.js";

/** A value, or why there is none. */
export type AdminResult<T> = { readonly ok: true; readonly value: T } | { readonly ok: false; readonly error: string };

/** The admin server's operations. */
export interface AdminClient {
  issue(grant: Grant): Promise<AdminResult<string>>;
  usage(runId: string): Promise<AdminResult<Usage>>;
  revoke(runId: string): Promise<AdminResult<undefined>>;
}

const ADMIN_TIMEOUT_MS = 15_000;

/**
 * A client for the admin server at `baseUrl` (http://127.0.0.1:<port>).
 * Never throws; the secret never appears in an error.
 */
export function createAdminClient(baseUrl: string, secret: string, fetchImpl: typeof fetch = fetch): AdminClient {
  const call = async (method: string, path: string, body?: unknown): Promise<AdminResult<{ status: number; body: unknown }>> => {
    try {
      const response = await fetchImpl(`${baseUrl}${path}`, {
        method,
        headers: { authorization: `Bearer ${secret}`, "content-type": "application/json" },
        ...(body === undefined ? {} : { body: JSON.stringify(body) }),
        signal: AbortSignal.timeout(ADMIN_TIMEOUT_MS),
      });
      const text = await response.text();
      let parsed: unknown;
      try {
        parsed = text === "" ? undefined : JSON.parse(text);
      } catch {
        parsed = undefined;
      }
      return { ok: true, value: { status: response.status, body: parsed } };
    } catch {
      return { ok: false, error: "the model proxy's admin server could not be reached" };
    }
  };

  return {
    async issue(grant) {
      const answer = await call("POST", "/grants", grant);
      if (!answer.ok) {
        return answer;
      }
      const token = (answer.value.body as { token?: unknown } | undefined)?.token;
      return answer.value.status === 201 && typeof token === "string"
        ? { ok: true, value: token }
        : { ok: false, error: `the model proxy refused the grant (HTTP ${answer.value.status})` };
    },
    async usage(runId) {
      const answer = await call("GET", `/runs/${encodeURIComponent(runId)}/usage`);
      if (!answer.ok) {
        return answer;
      }
      const usage = answer.value.body as { tokens?: unknown; costUsd?: unknown } | undefined;
      return answer.value.status === 200 && typeof usage?.tokens === "number" && typeof usage.costUsd === "number"
        ? { ok: true, value: { tokens: usage.tokens, costUsd: usage.costUsd } }
        : { ok: false, error: `the model proxy did not report the run's usage (HTTP ${answer.value.status})` };
    },
    async revoke(runId) {
      const answer = await call("DELETE", `/runs/${encodeURIComponent(runId)}`);
      if (!answer.ok) {
        return answer;
      }
      return answer.value.status === 204
        ? { ok: true, value: undefined }
        : { ok: false, error: `the model proxy did not end the run (HTTP ${answer.value.status})` };
    },
  };
}
