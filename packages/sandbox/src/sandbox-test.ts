// `greenwright sandbox test --image <image@sha256:...>`: starts one real
// sandbox and checks, from inside, that the walls hold: not root, a read-only
// system and workspace, no programs from /tmp, no network, and working
// process and memory limits. Run it once after installing a container runtime.
import type { RunProcess } from "@greenwright/sandbox";

/** What the self-test needs from the outside world. */
export interface SandboxTestDeps {
  readonly print: (line: string) => void;
  readonly run: RunProcess;
}

/**
 * Runs the self-test with `image`; returns the exit code.
 *
 * Stub: checks nothing.
 */
export async function runSandboxTest(_deps: SandboxTestDeps, _image: string): Promise<number> {
  return 1;
}