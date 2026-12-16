// The run broker that watch uses (Section 8.4): it opens a run by asking the
// model proxy's admin server for a grant, and closes it by reading the run's
// usage and revoking its token. The orchestrator decides when; this decides
// what the grant says.
import { randomBytes } from "node:crypto";
import type { ModelAgent, RunBroker } from "@greenwright/core";
import type { AdminClient } from "@greenwright/proxy";

/** What the broker needs. */
export interface ProxyBrokerOptions {
  readonly admin: AdminClient;
  /** Where sandboxes reach the model proxy. */
  readonly modelUrl: string;
  /** The model the host config gives `agent`, for a run on `repo` (or why there is none). */
  readonly modelFor: (agent: ModelAgent, repo: string) => { readonly ok: true; readonly value: string } | { readonly ok: false; readonly error: string };
  /** How long a run's token lives at most: the run's time limit. */
  readonly runTimeoutMs: number;
  /** The clock and the random part of run ids; tests pass fixed ones. */
  readonly now?: () => number;
  readonly randomId?: () => string;
}

/** The longest run id the admin server accepts, and how much of it the repository's name may take. */
const MAX_RUN_ID = 64;

/** A broker over the model proxy's admin server. Never throws. */
export function createProxyBroker(options: ProxyBrokerOptions): RunBroker {
  const now = options.now ?? Date.now;
  const randomId = options.randomId ?? randomRunPart;

  return {
    async begin(issue, agents, budget) {
      // Each agent's model, as the host config and the repository allow it;
      // a model two agents share is granted once.
      const models: string[] = [];
      for (const agent of agents) {
        const model = options.modelFor(agent, issue.repo);
        if (!model.ok) {
          return { ok: false, error: `no model for the ${agent} agent: ${model.error}` };
        }
        if (!models.includes(model.value)) {
          models.push(model.value);
        }
      }

      // The id names the issue, so the proxy's log can be read: "acme-shop-7-
      // 9f3a1c2e". The admin server accepts lower-case letters, digits and
      // "-", at most 64 of them; a long repository name is shortened.
      const tail = `-${issue.number}-${randomId()}`;
      const slug = issue.repo
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, "-")
        .replace(/^-+|-+$/g, "")
        .slice(0, MAX_RUN_ID - tail.length)
        .replace(/-+$/, "");
      const runId = `${slug === "" ? "run" : slug}${tail}`;

      const token = await options.admin.issue({
        runId,
        agent: agents.join("-").replace(/_/g, "-"),
        models,
        budget: { maxTokens: budget.maxTokens, maxCostUsd: budget.maxCostUsd },
        expiresAtMs: now() + options.runTimeoutMs,
      });
      return token.ok ? { ok: true, value: { runId, token: token.value, modelUrl: options.modelUrl } } : token;
    },

    async end(access) {
      // Revoked whatever happens to the usage: a run that is over must not
      // keep a working token.
      const usage = await options.admin.usage(access.runId);
      const revoked = await options.admin.revoke(access.runId);
      if (!revoked.ok) {
        return {
          ok: false,
          error: `could not revoke the token of run ${access.runId} (it expires at the end of the run's time limit): ${revoked.error}`,
        };
      }
      return usage;
    },
  };
}

/** Eight random hexadecimal digits, for run ids. */
export const randomRunPart = (): string => randomBytes(4).toString("hex");
