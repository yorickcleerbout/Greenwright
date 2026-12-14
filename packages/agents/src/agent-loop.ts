// The agent loop's program. The sandbox runs a stock Node.js image and gets
// no files from the host but the mounted workspace, so the program travels
// on stdin, inside the loop's JSON input, and a boot program of a few lines,
// the only argument, imports it from there. As an argument itself, the loop
// made the command line longer than the 32,767 characters Windows allows
// (ENAMETOOLONG on the first real run there).
import { readFileSync } from "node:fs";

/** The text of src/sandbox/agent-loop.mjs. */
export const AGENT_LOOP = readFileSync(new URL("./sandbox/agent-loop.mjs", import.meta.url), "utf8");
/**
 * How long the agent loop waits for one answer from the model proxy, read
 * from the program's own text so the two can never disagree.
 */
export const AGENT_LOOP_ANSWER_TIMEOUT_MS = readAnswerTimeout(AGENT_LOOP);

/**
 * The sandbox's program, for `node --input-type=module -e`: reads stdin,
 * takes the loop's code out of it, imports that from a data: URL (the loop
 * imports nothing but Node's built-ins, which a data: URL may) and runs it
 * on the rest. Prints one line of JSON, as the loop always has; input it
 * cannot read is `{ "error": "input" }`.
 */
export const AGENT_LOOP_BOOT = [
  'let text = "";',
  'process.stdin.setEncoding("utf8");',
  "for await (const chunk of process.stdin) text += chunk;",
  "let output;",
  "try {",
  "  const { loop, ...input } = JSON.parse(text);",
  '  const { runAgentLoop } = await import("data:text/javascript;base64," + Buffer.from(loop, "utf8").toString("base64"));',
  "  output = await runAgentLoop(input, process.env);",
  "} catch {",
  '  output = { error: "input" };',
  "}",
  "process.stdout.write(JSON.stringify(output));",
].join("\n");

/**
 * What the sandbox gets on stdin: the loop's input (the run token, the
 * request, the limits) as JSON, with the loop's code added as `loop`.
 */
export function agentLoopInput(input: Readonly<Record<string, unknown>>): string {
  return JSON.stringify({ ...input, loop: AGENT_LOOP });
}

function readAnswerTimeout(program: string): number {
  const found = /^const ANSWER_TIMEOUT_MS = ([\d_]+(?: \* [\d_]+)?);$/m.exec(program);
  if (found === null) throw new Error("greenwright's agent loop has no ANSWER_TIMEOUT_MS");
  // A number, or a product such as 15 * 60_000.
  return found[1]!.split(" * ").reduce((product, factor) => product * Number(factor.replaceAll("_", "")), 1);
}
