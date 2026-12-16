// The intake agent's run (Section 5.1): the request goes to the model from
// inside the intake sandbox, which can reach the model proxy and nothing else,
// has no workspace, and holds no key. The run token and the request reach the
// sandbox on stdin only, never as arguments or environment, which `podman
// inspect` would show. The host reads the answer back and checks it.
import { randomBytes } from "node:crypto";
import { describeModelFailure } from "./model-failure.js";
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
 * How long the program in the intake sandbox waits for the model proxy's
 * answer: an intake answer takes seconds, but the proxy may retry a busy
 * provider, and only the proxy decides when to give up.
 */
export const INTAKE_ANSWER_TIMEOUT_MS = 15 * 60_000;

/** The sandbox gets a minute more than its program waits before it is stopped. */
export const INTAKE_TIMEOUT_MS = INTAKE_ANSWER_TIMEOUT_MS + 60_000;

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
      signal: AbortSignal.timeout(${INTAKE_ANSWER_TIMEOUT_MS}),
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

/** What the program in the sandbox prints. */
type CallerOutput = { readonly status: number; readonly body: unknown } | { readonly error: string };

/**
 * Asks `model` to judge `issue`, from inside the intake sandbox, and checks
 * the answer. Errors are Greenwright's own words: nothing the sandbox or the
 * model printed is repeated. Never throws.
 */
export async function runIntake(deps: IntakeRunDeps, issue: IntakeIssue, access: RunAccess, model: string): Promise<IntakeAnswer> {
  const randomId = deps.randomId ?? (() => randomBytes(4).toString("hex"));
  const outcome = await runSandbox(
    deps.runtime,
    {
      profile: "intake",
      name: `greenwright-intake-${randomId()}`,
      image: deps.image,
      command: ["node", "-e", INTAKE_CALLER],
      env: { GREENWRIGHT_MODEL_URL: access.modelUrl },
      input: JSON.stringify({ token: access.token, request: intakeRequest(issue, model) }),
    },
    deps.run,
    { timeoutMs: INTAKE_TIMEOUT_MS },
  );
  if (!outcome.ok) {
    return { ok: false, error: outcome.error };
  }
  if (outcome.value.timedOut) {
    return { ok: false, error: "the intake sandbox took too long" };
  }
  if (outcome.value.exitCode !== 0) {
    return { ok: false, error: `the intake sandbox ended with exit code ${outcome.value.exitCode}` };
  }

  let output: CallerOutput;
  try {
    output = JSON.parse(outcome.value.stdout.trim()) as CallerOutput;
  } catch {
    return { ok: false, error: "the intake sandbox printed something unexpected" };
  }
  if (typeof output !== "object" || output === null) {
    return { ok: false, error: "the intake sandbox printed something unexpected" };
  }
  if ("error" in output) {
    return { ok: false, error: "the intake sandbox could not reach the model proxy" };
  }
  if (output.status !== 200) {
    return { ok: false, error: describeModelFailure(output.status, output.body) };
  }
  return parseIntakeAnswer(output.body);
}
