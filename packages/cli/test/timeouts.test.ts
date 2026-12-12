import { AGENT_LOOP_ANSWER_TIMEOUT_MS } from "@greenwright/agents";
import { LONGEST_ANSWER_MS, PROVIDER_RETRIES } from "@greenwright/proxy";
import { describe, expect, it } from "vitest";
import { AGENT_TIMEOUT_MS } from "../src/agent-runner.js";
import { INTAKE_ANSWER_TIMEOUT_MS, INTAKE_CALLER, INTAKE_TIMEOUT_MS } from "../src/intake-runner.js";

// A sandbox that stops waiting while the proxy is still retrying or still
// receiving a long answer turns a slow answer into a failed run. So every
// wait is longer than the one inside it: the proxy's, the program's in the
// sandbox, then the sandbox's own.
describe("timeouts", () => {
  it("are each longer than the wait inside them: the model proxy's, the program's in the sandbox, the sandbox's", () => {
    // The proxy answers within its retry window plus one attempt of ten minutes.
    expect(LONGEST_ANSWER_MS).toBe(PROVIDER_RETRIES.windowMs + 10 * 60_000);
    expect(AGENT_LOOP_ANSWER_TIMEOUT_MS).toBeGreaterThan(LONGEST_ANSWER_MS);
    expect(AGENT_TIMEOUT_MS).toBeGreaterThan(AGENT_LOOP_ANSWER_TIMEOUT_MS);
    expect(INTAKE_ANSWER_TIMEOUT_MS).toBeGreaterThan(LONGEST_ANSWER_MS);
    expect(INTAKE_CALLER).toContain(`AbortSignal.timeout(${INTAKE_ANSWER_TIMEOUT_MS})`);
    expect(INTAKE_TIMEOUT_MS).toBeGreaterThan(INTAKE_ANSWER_TIMEOUT_MS);
  });
});
