// The agent loop's program, as text for `node --input-type=module -e`: the
// sandbox runs a stock Node.js image and gets no files from the host but the
// mounted workspace, so the program travels as an argument. It holds no
// secret (the run token arrives on stdin), so showing it in `podman inspect`
// gives nothing away.
import { readFileSync } from "node:fs";

/** The text of src/sandbox/agent-loop.mjs. */
export const AGENT_LOOP = readFileSync(new URL("./sandbox/agent-loop.mjs", import.meta.url), "utf8");
/**
 * How long the agent loop waits for one answer from the model proxy, read
 * from the program's own text so the two can never disagree.
 */
export const AGENT_LOOP_ANSWER_TIMEOUT_MS = readAnswerTimeout(AGENT_LOOP);

function readAnswerTimeout(program: string): number {
  const found = /^const ANSWER_TIMEOUT_MS = ([\d_]+(?: \* [\d_]+)?);$/m.exec(program);
  if (found === null) throw new Error("greenwright's agent loop has no ANSWER_TIMEOUT_MS");
  // A number, or a product such as 15 * 60_000.
  return found[1]!.split(" * ").reduce((product, factor) => product * Number(factor.replaceAll("_", "")), 1);
}
