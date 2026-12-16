// The model proxy's admin side: how Greenwright, on the host, hands out run
// tokens, reads what a run has used, and ends a run. It is a separate server
// on its own port, published only to the host's loopback interface, and every
// request must carry the admin secret, which no sandbox ever sees.
import { createHash, timingSafeEqual } from "node:crypto";
import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import type { Usage } from "./budget.js";
import type { Grant, RunTokens } from "./run-tokens.js";

/** What the admin server needs. */
export interface AdminOptions {
  readonly tokens: RunTokens;
  readonly usage: (runId: string) => Usage;
  /** At least 32 characters; requests carry it as "Authorization: Bearer <secret>". */
  readonly secret: string;
  readonly now?: () => number;
}

const MIN_SECRET_LENGTH = 32;
const MAX_GRANT_BYTES = 64 * 1024;
/** A run id or agent name: lower-case letters, digits and "-". */
const NAME = /^[a-z0-9][a-z0-9-]{0,63}$/;
const RUN_PATH = /^\/runs\/([a-z0-9][a-z0-9-]{0,63})(\/usage)?$/;

/** The SHA-256 of a text: equal-length values that timingSafeEqual can compare. */
const digest = (text: string) => createHash("sha256").update(text, "utf8").digest();

/**
 * Creates the admin server; the caller decides where it listens. Every request
 * ends in an answer; nothing throws out of a request.
 */
export function createAdminServer(options: AdminOptions): Server {
  const now = options.now ?? Date.now;
  const expected = digest(`Bearer ${options.secret}`);

  return createServer((request, response) => {
    void handle(request, response).catch(() => reply(response, 500, { error: "the admin server failed" }));
  });

  async function handle(request: IncomingMessage, response: ServerResponse): Promise<void> {
    // The secret is compared as fingerprints, in constant time. A secret that
    // is too short makes every request fail: a weak secret is never accepted.
    const given = request.headers.authorization ?? "";
    if (options.secret.length < MIN_SECRET_LENGTH || !timingSafeEqual(digest(given), expected)) {
      reply(response, 401, { error: "no valid admin secret" });
      return;
    }

    if (request.method === "POST" && request.url === "/grants") {
      const grant = readGrant(await readJson(request), now());
      if (grant === undefined) {
        reply(response, 400, { error: "not a valid grant" });
        return;
      }
      reply(response, 201, { token: options.tokens.issue(grant) });
      return;
    }

    const run = RUN_PATH.exec(request.url ?? "");
    const runId = run?.[1];
    if (runId !== undefined && run?.[2] === "/usage" && request.method === "GET") {
      reply(response, 200, options.usage(runId));
      return;
    }
    if (runId !== undefined && run?.[2] === undefined && request.method === "DELETE") {
      options.tokens.revoke(runId);
      reply(response, 204);
      return;
    }
    reply(response, 404, { error: "not found" });
  }
}

/** A grant, checked field by field, or undefined. */
function readGrant(value: unknown, nowMs: number): Grant | undefined {
  if (typeof value !== "object" || value === null) {
    return undefined;
  }
  const { runId, agent, models, budget, expiresAtMs } = value as Record<string, unknown>;
  if (typeof runId !== "string" || !NAME.test(runId) || typeof agent !== "string" || !NAME.test(agent)) {
    return undefined;
  }
  if (
    !Array.isArray(models) ||
    models.length === 0 ||
    models.length > 20 ||
    !models.every((model) => typeof model === "string" && /^[A-Za-z0-9._:-]{1,100}$/.test(model))
  ) {
    return undefined;
  }
  const { maxTokens, maxCostUsd } = (typeof budget === "object" && budget !== null ? budget : {}) as Record<string, unknown>;
  if (!(typeof maxTokens === "number" && Number.isSafeInteger(maxTokens) && maxTokens > 0)) {
    return undefined;
  }
  if (!(typeof maxCostUsd === "number" && Number.isFinite(maxCostUsd) && maxCostUsd > 0)) {
    return undefined;
  }
  if (!(typeof expiresAtMs === "number" && Number.isSafeInteger(expiresAtMs) && expiresAtMs > nowMs)) {
    return undefined;
  }
  return { runId, agent, models: models as string[], budget: { maxTokens, maxCostUsd }, expiresAtMs };
}

async function readJson(request: IncomingMessage): Promise<unknown> {
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of request) {
    size += (chunk as Buffer).length;
    if (size > MAX_GRANT_BYTES) {
      return undefined;
    }
    chunks.push(chunk as Buffer);
  }
  try {
    return JSON.parse(Buffer.concat(chunks).toString("utf8"));
  } catch {
    return undefined;
  }
}

function reply(response: ServerResponse, status: number, body?: unknown): void {
  if (body === undefined) {
    response.writeHead(status).end();
    return;
  }
  response.writeHead(status, { "content-type": "application/json" }).end(JSON.stringify(body));
}
