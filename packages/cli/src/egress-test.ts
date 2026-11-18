// `greenwright sandbox test-egress --image <node-image@sha256:...>`: starts the
// egress proxy and an install sandbox behind it, and checks from inside the
// sandbox that a registry is reachable through the proxy and nothing else is:
// not another site, not a metadata address, and not the internet directly.
import type { RunProcess } from "@greenwright/sandbox";

/** What the egress self-test needs from the outside world. */
export interface EgressTestDeps {
  readonly print: (line: string) => void;
  readonly run: RunProcess;
}

/**
 * Runs the egress self-test with `image` (a Node.js image); returns the exit code.
 *
 * Stub: checks nothing.
 */
export async function runEgressTest(_deps: EgressTestDeps, _image: string): Promise<number> {
  return 1;
}