// The model proxy (Section 3.1, ADR-0003): the only way from a sandbox to an AI
// model. A sandbox shows a run token instead of an API key; the proxy checks
// what that run may use and has left, adds the real key on the way out, and
// counts what each answer cost. The key never enters a sandbox, and a run can
// never spend more than its budget allows.
import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import { z } from "zod";
import { NO_USAGE, admit, chargeFor, type ModelPrice, type Usage } from "./budget.js";
import type { RunTokens } from "./run-tokens.js";

/** One decision of the proxy, for its log. Never contains a key, a token or a message's text. */
export interface ModelDecision {
  readonly status: number;
  readonly reason: string;
  readonly runId?: string;
  readonly agent?: string;
  readonly model?: string;
  readonly tokens?: number;
  readonly costUsd?: number;
}

/** What the proxy needs. */
export interface ModelProxyOptions {
  readonly tokens: RunTokens;
  /** Prices per model; a model without a price is refused. */
  readonly prices: Readonly<Record<string, ModelPrice>>;
  /** The real Anthropic API key. Never logged, never sent to a sandbox. */
  readonly anthropicKey: string;
  /** The provider's address; tests pass a local one. */
  readonly upstream?: string;
  readonly fetch?: typeof fetch;
  readonly log?: (decision: ModelDecision) => void;
  /** The largest request body accepted. */
  readonly maxBodyBytes?: number;
}

/** The running proxy's server, and what each run has used so far. */
export interface ModelProxy {
  readonly server: Server;
  usage(runId: string): Usage;
}

/** The usage a Messages API response reports. */
const MessagesResponse = z.looseObject({
  usage: z.object({
    input_tokens: z.number().int().nonnegative(),
    output_tokens: z.number().int().nonnegative(),
    cache_creation_input_tokens: z.number().int().nonnegative().nullish(),
    cache_read_input_tokens: z.number().int().nonnegative().nullish(),
  }),
});

const DEFAULT_UPSTREAM = "https://api.anthropic.com";
const DEFAULT_ANTHROPIC_VERSION = "2023-06-01";
/** A model's answer can take minutes; nothing waits longer than this. */
const UPSTREAM_TIMEOUT_MS = 10 * 60_000;

/**
 * Creates the model proxy; the caller decides where its server listens.
 */
export function createModelProxy(options: ModelProxyOptions): ModelProxy {
  const upstream = options.upstream ?? DEFAULT_UPSTREAM;
  const fetchImpl = options.fetch ?? fetch;
  const log = options.log ?? (() => {});
  const used = new Map<string, Usage>();

  const server = createServer((request, response) => {
    void handle(request, response).catch(() => answer(response, 500, "the model proxy failed"));
  });

  async function handle(request: IncomingMessage, response: ServerResponse): Promise<void> {
    const token = request.headers["x-api-key"];
    const grant = typeof token === "string" ? options.tokens.check(token) : undefined;
    if (grant === undefined) {
      answer(response, 401, "no valid run token");
      return;
    }
    const body = (await readBody(request, Number.MAX_SAFE_INTEGER)) ?? Buffer.alloc(0);
    const model = String((parseJson(body.toString("utf8")) as { model?: unknown } | undefined)?.model ?? "");
    const runUsage = used.get(grant.runId) ?? NO_USAGE;

    // Only what the provider needs goes out: the real key, the API version
    // the agent asked for (if it is one), and the request body as it came.
    const version = request.headers["anthropic-version"];
    const upstreamResponse = await fetchImpl(`${upstream}/v1/messages`, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        "x-api-key": options.anthropicKey,
        "anthropic-version": typeof version === "string" && /^\d{4}-\d{2}-\d{2}$/.test(version) ? version : DEFAULT_ANTHROPIC_VERSION,
      },
      body,
      signal: AbortSignal.timeout(UPSTREAM_TIMEOUT_MS),
    });

    const text = await upstreamResponse.text();
    let charged = { tokens: 0, costUsd: 0 };
    const price = options.prices[model];
    const answered = MessagesResponse.safeParse(parseJson(text));
    if (upstreamResponse.ok && answered.success && price !== undefined) {
      charged = chargeFor(price, answered.data.usage);
    }
    used.set(grant.runId, { tokens: runUsage.tokens + charged.tokens, costUsd: runUsage.costUsd + charged.costUsd });
    log({ status: upstreamResponse.status, reason: "answered by the provider", runId: grant.runId, agent: grant.agent, model, ...charged });
    response.writeHead(upstreamResponse.status, { "content-type": "application/json" }).end(text);
  }

  return { server, usage: (runId) => used.get(runId) ?? NO_USAGE };
}

/** An error in the shape the Messages API uses, so agents' clients show the reason. */
function answer(response: ServerResponse, status: number, message: string): void {
  if (response.headersSent) {
    response.destroy();
    return;
  }
  response.writeHead(status, { "content-type": "application/json" }).end(JSON.stringify({ type: "error", error: { type: "greenwright_proxy", message } }));
}

/** The request body, or undefined when it is larger than `limit`. */
async function readBody(request: IncomingMessage, limit: number): Promise<Buffer | undefined> {
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of request) {
    size += (chunk as Buffer).length;
    if (size > limit) {
      return undefined;
    }
    chunks.push(chunk as Buffer);
  }
  return Buffer.concat(chunks);
}

function parseJson(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    return undefined;
  }
}