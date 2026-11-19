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

/**
 * Creates the admin server; the caller decides where it listens.
 *
 * Stub: refuses every request.
 */
export function createAdminServer(_options: AdminOptions): Server {
  return createServer((_request: IncomingMessage, response: ServerResponse) => {
    response.writeHead(501).end();
  });
}