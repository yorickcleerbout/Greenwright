// The intake agent's run (Section 5.1): the request goes to the model from
// inside the intake sandbox, which can reach the model proxy and nothing else,
// has no workspace, and holds no key. The run token and the request reach the
// sandbox on stdin only, never as arguments or environment, which `podman
// inspect` would show. The host reads the answer back and checks it.
import { randomBytes } from "node:crypto";
import { intakeRequest, parseIntakeAnswer, type IntakeAnswer, type IntakeIssue } from "@greenwright/agents";
import type { RunAccess } from "@greenwright/core";
import { runSandbox, type RunProcess, type Runtime } from "@greenwright/sandbox";

/** What an intake run needs: the runtime, and the pinned Node.js image the sandbox runs on. */
export interface IntakeRunDeps {
  readonly run: RunProcess;
  readonly runtime: Runtime;
  readonly image: string;
  /** The random part of the sandbox's name; tests pass a fixed one. */
  readonly randomId?: () => string;
}

/**
 * The program inside the sandbox: reads the run token and the request from
 * stdin, sends the request to the model proxy with the token, and prints one
 * line of JSON: the proxy's status and answer, or that it could not be reached.
 * Node.js built-ins only, so a stock Node.js image runs it.
 */
export const INTAKE_CALLER = `
let input = "";
process.stdin.setEncoding("utf8");
process.stdin.on("data", (chunk) => (input += chunk));
process.stdin.on("end", async () => {
  try {
    const { token, request } = JSON.parse(input);
    const response = await fetch(process.env.GREENWRIGHT_MODEL_URL + "/v1/messages", {
      method: "POST",
      headers: { "content-type": "application/json", "x-api-key": token, "anthropic-version": "2023-06-01" },
      body: JSON.stringify(request),
      signal: AbortSignal.timeout(240000),
    });
    const text = await response.text();
    let body = null;
    try { body = JSON.parse(text); } catch {}
    process.stdout.write(JSON.stringify({ status: response.status, body }));
  } catch {
    process.stdout.write(JSON.stringify({ error: "unreachable" }));
  }
});
`;

/** A model's answer takes seconds; the sandbox gets five minutes before it is stopped. */
const INTAKE_TIMEOUT_MS = 300_000;

/**
 * Asks `model` to judge `issue`, from inside the intake sandbox.
 *
 * Stub: asks nothing.
 */
export async function runIntake(_deps: IntakeRunDeps, _issue: IntakeIssue, _access: RunAccess, _model: string): Promise<IntakeAnswer> {
  return { ok: false, error: "not implemented yet" };
}