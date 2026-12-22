// The dashboard's server (ADR-0024).
import type { StoreResult } from "@greenwright/core";

/** The only address the dashboard ever listens on: this machine. */
export const DASHBOARD_ADDRESS = "127.0.0.1";

/** Where the data comes from: read anew for every request. */
export interface DashboardSource {
  overview(): StoreResult<unknown>;
  /** One issue, or undefined when it is not tracked. */
  issue(repo: string, number: number): StoreResult<unknown>;
}

export interface DashboardServerOptions {
  /** The port to listen on; 0 for any free one. */
  readonly port: number;
  readonly token: string;
  readonly source: DashboardSource;
}

export interface DashboardServer {
  readonly port: number;
  /** The dashboard's address, without the token. */
  readonly url: string;
  /** Stops listening and ends every open connection. */
  close(): Promise<void>;
}

/** Starts the server. Never throws: a port that is taken is an error result. */
export async function startDashboardServer(_options: DashboardServerOptions): Promise<StoreResult<DashboardServer>> {
  return { ok: false, error: "not implemented" };
}
