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

/**
 * Creates the model proxy; the caller decides where its server listens.
 *
 * Stub: refuses every request.
 */
export function createModelProxy(_options: ModelProxyOptions): ModelProxy {
  const server = createServer((_request: IncomingMessage, response: ServerResponse) => {
    response.writeHead(501, { "content-type": "application/json" }).end(JSON.stringify({ type: "error", error: { type: "greenwright_proxy", message: "not implemented yet" } }));
  });
  return { server, usage: () => NO_USAGE };
}