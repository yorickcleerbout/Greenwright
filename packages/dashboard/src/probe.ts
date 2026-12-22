// Finding out who answers on the dashboard's port, before a person is sent
// there with the token (ADR-0024). While Greenwright is not running, any
// program of any user can listen on that port and serve a page that reads the
// token from the address. So the server must first prove that it knows the
// token, and is never told it.
import { randomBytes } from "node:crypto";
import { request } from "node:http";
import { proofFor, sameSecret } from "./proof.js";
import { DASHBOARD_ADDRESS } from "./server.js";

/** Who answers: this Greenwright's dashboard, nobody, or something else. */
export type ProbeResult = "ours" | "free" | "other";

/** On this machine an answer takes milliseconds; one that takes longer is not the dashboard's. */
const TIMEOUT_MS = 3_000;
/** A proof is far smaller; more than this is not one. */
const MAX_ANSWER = 1_024;

/** Asks whoever listens on `port` of this machine to prove it knows `token`. Never throws, and never sends the token. */
export async function probeDashboard(port: number, token: string): Promise<ProbeResult> {
  // New every time: an answer overheard earlier proves nothing.
  const nonce = randomBytes(32).toString("base64url");
  return await new Promise((resolve) => {
    const asked = request({ host: DASHBOARD_ADDRESS, port, path: `/api/proof?nonce=${nonce}`, agent: false, signal: AbortSignal.timeout(TIMEOUT_MS) });
    asked.on("error", (error: NodeJS.ErrnoException) => resolve(error.code === "ECONNREFUSED" ? "free" : "other"));
    asked.on("response", (response) => {
      let text = "";
      response.setEncoding("utf8");
      response.on("error", () => resolve("other"));
      response.on("data", (chunk: string) => {
        text += chunk;
        if (text.length > MAX_ANSWER) response.destroy(new Error("too long to be a proof"));
      });
      response.on("end", () => resolve(sameSecret(text, JSON.stringify({ proof: proofFor(token, nonce) })) ? "ours" : "other"));
    });
    asked.end();
  });
}
