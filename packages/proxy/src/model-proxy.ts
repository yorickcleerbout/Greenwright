// The model proxy (Section 3.1, ADR-0003): the only way from a sandbox to an AI
// model. A sandbox shows a run token instead of an API key; the proxy checks
// what that run may use and has left, adds the real key on the way out, and
// counts what each answer cost. The key never enters a sandbox, and a run can
// never spend more than its budget allows. It uses only Node.js built-ins, so
// it runs in a stock Node.js image, like the egress proxy.
import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import { NO_USAGE, admit, chargeFor, type ModelPrice, type Usage, type ResponseUsage } from "./budget.js";
import { PROVIDER_RETRIES, retryDelay } from "./retry.js";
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
  /** Waits between retries, the jitter, and the clock; tests pass their own. */
  readonly sleep?: (ms: number) => Promise<void>;
  readonly random?: () => number;
  readonly now?: () => number;
}

/** The running proxy's server, and what each run has used so far. */
export interface ModelProxy {
  readonly server: Server;
  usage(runId: string): Usage;
}

/** The fields of a Messages API request the proxy reads; everything else is passed on as it is. */
interface MessagesRequest {
  readonly model: string;
  readonly maxTokens: number;
  readonly stream: boolean;
}

/** Reads those fields, or undefined when `value` is not a Messages API request. */
function readMessagesRequest(value: unknown): MessagesRequest | undefined {
  if (!isRecord(value)) {
    return undefined;
  }
  const { model, max_tokens: maxTokens, stream } = value;
  if (typeof model !== "string" || model === "" || !isCount(maxTokens) || maxTokens === 0) {
    return undefined;
  }
  if (stream !== undefined && typeof stream !== "boolean") {
    return undefined;
  }
  return { model, maxTokens, stream: stream === true };
}

/** The usage a Messages API response reports, or undefined when it reports none. */
function readUsage(value: unknown): ResponseUsage | undefined {
  if (!isRecord(value) || !isRecord(value.usage)) {
    return undefined;
  }
  const usage = value.usage;
  const cacheWrite = usage.cache_creation_input_tokens ?? 0;
  const cacheRead = usage.cache_read_input_tokens ?? 0;
  if (!isCount(usage.input_tokens) || !isCount(usage.output_tokens) || !isCount(cacheWrite) || !isCount(cacheRead)) {
    return undefined;
  }
  return { input_tokens: usage.input_tokens, output_tokens: usage.output_tokens, cache_creation_input_tokens: cacheWrite, cache_read_input_tokens: cacheRead };
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** A whole number of tokens: zero or more. */
function isCount(value: unknown): value is number {
  return typeof value === "number" && Number.isSafeInteger(value) && value >= 0;
}

const DEFAULT_UPSTREAM = "https://api.anthropic.com";
const DEFAULT_ANTHROPIC_VERSION = "2023-06-01";
/** A model's answer can take minutes; nothing waits longer than this. */
const UPSTREAM_TIMEOUT_MS = 10 * 60_000;

/**
 * The longest the proxy can take to answer one request, retries included:
 * no retry starts after the retry window, and each attempt ends within
 * UPSTREAM_TIMEOUT_MS. Every sandbox waits longer than this.
 */
export const LONGEST_ANSWER_MS = PROVIDER_RETRIES.windowMs + UPSTREAM_TIMEOUT_MS;
const DEFAULT_MAX_BODY_BYTES = 1024 * 1024;

/**
 * Creates the model proxy; the caller decides where its server listens.
 * Every request ends in an answer from the provider or a refusal; nothing
 * throws out of a request.
 */
export function createModelProxy(options: ModelProxyOptions): ModelProxy {
  const upstream = options.upstream ?? DEFAULT_UPSTREAM;
  const fetchImpl = options.fetch ?? fetch;
  const log = options.log ?? (() => {});
  const maxBodyBytes = options.maxBodyBytes ?? DEFAULT_MAX_BODY_BYTES;
  const sleep = options.sleep ?? ((ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms)));
  const random = options.random ?? Math.random;
  const now = options.now ?? Date.now;
  const used = new Map<string, Usage>();
  // One request at a time per run, so two requests can never both fit a
  // budget that only one of them fits.
  const inFlight = new Set<string>();

  const server = createServer((request, response) => {
    void handle(request, response).catch(() => answer(response, 500, "the model proxy failed"));
  });

  async function handle(request: IncomingMessage, response: ServerResponse): Promise<void> {
    const token = request.headers["x-api-key"];
    const grant = typeof token === "string" ? options.tokens.check(token) : undefined;
    if (grant === undefined) {
      refuse(response, 401, "no valid run token");
      return;
    }
    const who = { runId: grant.runId, agent: grant.agent };
    if (request.method !== "POST" || request.url !== "/v1/messages") {
      refuse(response, 404, "only POST /v1/messages is available", who);
      return;
    }
    if (inFlight.has(grant.runId)) {
      refuse(response, 429, "this run already has a request in progress", who);
      return;
    }
    inFlight.add(grant.runId);
    try {
      const body = await readBody(request, maxBodyBytes);
      if (body === undefined) {
        refuse(response, 413, `the request is larger than ${maxBodyBytes} bytes`, who);
        return;
      }
      const parsed = readMessagesRequest(parseJson(body.toString("utf8")));
      if (parsed === undefined) {
        refuse(response, 400, "the request is not a Messages API request", who);
        return;
      }
      const { model, maxTokens, stream } = parsed;
      if (stream) {
        refuse(response, 400, "streaming is not supported: an answer is counted when it is complete", { ...who, model });
        return;
      }
      const runUsage = used.get(grant.runId) ?? NO_USAGE;
      const admission = admit(grant, runUsage, { model, maxTokens }, options.prices);
      if (!admission.ok) {
        refuse(response, admission.status, admission.reason, { ...who, model });
        return;
      }

      // Only what the provider needs goes out: the real key, the API version
      // the agent asked for (if it is one), and the request body as it came.
      const version = request.headers["anthropic-version"];
      const send = () =>
        fetchImpl(`${upstream}/v1/messages`, {
          method: "POST",
          headers: {
            "content-type": "application/json",
            "x-api-key": options.anthropicKey,
            "anthropic-version": typeof version === "string" && /^\d{4}-\d{2}-\d{2}$/.test(version) ? version : DEFAULT_ANTHROPIC_VERSION,
          },
          body,
          signal: AbortSignal.timeout(UPSTREAM_TIMEOUT_MS),
        });

      // A busy, failing or unreachable provider is tried again (retry.ts),
      // inside this run's one request in flight, so the run waits instead of
      // failing. Nothing is counted for a failed attempt: only an answer is.
      const firstAttempt = now();
      let upstreamResponse: Response | undefined;
      for (let retry = 1; ; retry += 1) {
        try {
          upstreamResponse = await send();
        } catch {
          upstreamResponse = undefined;
        }
        const failure =
          upstreamResponse === undefined
            ? {}
            : {
                status: upstreamResponse.status,
                retryAfter: upstreamResponse.headers.get("retry-after"),
                shouldRetry: upstreamResponse.headers.get("x-should-retry"),
              };
        const delay = upstreamResponse?.ok ? undefined : retryDelay(failure, retry, now() - firstAttempt, random());
        if (delay === undefined) break;
        const what = upstreamResponse === undefined ? "the provider could not be reached" : `the provider answered HTTP ${upstreamResponse.status}`;
        log({
          status: upstreamResponse?.status ?? 502,
          reason: `${what}: trying again in ${delay / 1000} s (retry ${retry} of ${PROVIDER_RETRIES.maxRetries})`,
          ...who,
          model,
        });
        // The failed answer is not needed; reading it to the end frees its connection.
        await upstreamResponse?.arrayBuffer().catch(() => undefined);
        await sleep(delay);
      }
      if (upstreamResponse === undefined) {
        refuse(response, 502, "the provider could not be reached", { ...who, model });
        return;
      }

      const text = await upstreamResponse.text();
      let charged = { tokens: 0, costUsd: 0 };
      if (upstreamResponse.ok) {
        const usage = readUsage(parseJson(text));
        const price = Object.hasOwn(options.prices, model) ? options.prices[model] : undefined;
        if (usage !== undefined && price !== undefined) {
          charged = chargeFor(price, usage);
        }
      }
      used.set(grant.runId, { tokens: runUsage.tokens + charged.tokens, costUsd: runUsage.costUsd + charged.costUsd });
      log({ status: upstreamResponse.status, reason: "answered by the provider", ...who, model, ...charged });
      response.writeHead(upstreamResponse.status, { "content-type": "application/json" }).end(text);
    } finally {
      inFlight.delete(grant.runId);
    }
  }

  function refuse(response: ServerResponse, status: number, reason: string, context: Partial<ModelDecision> = {}): void {
    log({ status, reason, ...context });
    answer(response, status, reason);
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
