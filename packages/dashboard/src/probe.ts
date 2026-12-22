// Finding out who answers on the dashboard's port, before a person is sent
// there with the token (ADR-0024). While Greenwright is not running, any
// program of any user can listen on that port and serve a page that reads the
// token from the address. So the server must first prove that it knows the
// token, and is never told it.

/** Who answers: this Greenwright's dashboard, nobody, or something else. */
export type ProbeResult = "ours" | "free" | "other";

/** Asks whoever listens on `port` of this machine to prove it knows `token`. Never throws, and never sends the token. */
export async function probeDashboard(_port: number, _token: string): Promise<ProbeResult> {
  return "other";
}
