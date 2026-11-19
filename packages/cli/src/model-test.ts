// `greenwright sandbox test-model --image <node-image@sha256:...> --model <name>
// --input-price <usd> --output-price <usd>`: starts the model proxy with the
// API key from ANTHROPIC_API_KEY, gives a sandbox a run token, and checks from
// inside it that the key is not there, a wrong token is refused, one small
// request is answered, and the internet cannot be reached without the proxy.
// Then it checks on the host that the proxy counted what that answer cost.
import type { RunProcess } from "@greenwright/sandbox";

/** What the model self-test needs from the outside world. */
export interface ModelTestDeps {
  readonly print: (line: string) => void;
  readonly run: RunProcess;
  readonly env: Readonly<Record<string, string | undefined>>;
  readonly fetch: typeof fetch;
}

/** The model to try, and its prices in US dollars per million tokens. */
export interface ModelTestOptions {
  readonly image: string;
  readonly model: string;
  readonly inputPrice: number;
  readonly outputPrice: number;
}

/**
 * Runs the model self-test; returns the exit code.
 *
 * Stub: checks nothing.
 */
export async function runModelTest(_deps: ModelTestDeps, _options: ModelTestOptions): Promise<number> {
  return 1;
}