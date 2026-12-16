// Reading a model's final answer (Section 5), the same way for every agent:
// a finished Messages response whose blocks are text alone (reasoning blocks
// read past), holding exactly one JSON object, alone or in one ```json block.
// What that object must say is each agent's own schema. Errors never repeat
// the model's text.
import { z } from "zod";

/** One JSON value from the model's answer, or why there is none. */
export type JsonAnswer = { readonly ok: true; readonly value: unknown } | { readonly ok: false; readonly error: string };

/** What the Messages API answers, as far as an agent reads it. */
const Response = z.object({
  stop_reason: z.string().nullable(),
  content: z.array(z.object({ type: z.string(), text: z.string().optional() })),
});

/** The blocks in which a model shows its reasoning before it answers: read past, never as the answer. */
const REASONING = new Set(["thinking", "redacted_thinking"]);

/** One JSON object, alone or in a single ```json block, as models like to write it. */
const FENCED = /^```(?:json)?\n([\s\S]*)\n```$/;

/** The JSON object in the model's answer. Never throws. */
export function readJsonAnswer(response: unknown): JsonAnswer {
  const shaped = Response.safeParse(response);
  if (!shaped.success) {
    return { ok: false, error: "the model proxy's answer is not a Messages response" };
  }
  // A cut-off answer (max_tokens) may be missing exactly the part that mattered.
  if (shaped.data.stop_reason !== "end_turn") {
    return { ok: false, error: `the model did not finish its answer (stop reason: ${shaped.data.stop_reason ?? "none"})` };
  }
  // A model may think before it answers: its reasoning comes in blocks of
  // its own, which are not the answer. Everything else must be text.
  const blocks = shaped.data.content.filter((block) => !REASONING.has(block.type));
  if (blocks.length === 0 || blocks.some((block) => block.type !== "text" || block.text === undefined)) {
    // Block types are the API's own words, but come through the proxy: only plain names are repeated.
    const held = [...new Set(blocks.map((block) => (/^[a-z_]{1,40}$/.test(block.type) ? block.type : "unknown")))];
    return { ok: false, error: `the model's answer is not text alone (it holds: ${held.join(", ") || "nothing"})` };
  }

  const text = blocks
    .map((block) => block.text)
    .join("")
    .trim();
  const json = (FENCED.exec(text)?.[1] ?? text).trim();
  if (!json.startsWith("{") || !json.endsWith("}")) {
    return { ok: false, error: "the model's answer is not one JSON object" };
  }
  try {
    return { ok: true, value: JSON.parse(json) as unknown };
  } catch {
    return { ok: false, error: "the model's answer is not one JSON object" };
  }
}

/**
 * Where a schema refused the answer, and what was wrong there, in
 * Greenwright's own words: a limit, a missing field, keys that were not asked
 * for. Never what the answer says, not even the names of its keys.
 * The words go to the status comment, and to the model when it tries again.
 */
export function formError(error: z.ZodError): string {
  const issue = error.issues[0];
  const where = issue?.path.map(String).join(".") || "the answer";
  return `the model's answer is not in the expected form (at ${where}: ${issue === undefined ? "not valid" : describe(issue)})`;
}

/** What `issue` found wrong, without the value it found. */
function describe(issue: z.core.$ZodIssue): string {
  switch (issue.code) {
    case "too_big":
    case "too_small": {
      const most = issue.code === "too_big";
      const limit = Number(most ? issue.maximum : issue.minimum);
      const unit = issue.origin === "string" ? "character" : issue.origin === "array" ? "item" : "";
      return `${most ? "at most" : "at least"} ${limit}${unit === "" ? "" : ` ${unit}${limit === 1 ? "" : "s"}`}`;
    }
    case "invalid_type":
      // A missing field reads as undefined; anything else is the wrong kind of value.
      return issue.input === undefined ? "missing" : `not ${issue.expected === "int" ? "a whole number" : `a ${issue.expected}`}`;
    case "unrecognized_keys":
      // Counted, not named: a key is text the model wrote.
      return `${issue.keys.length} ${issue.keys.length === 1 ? "key that was" : "keys that were"} not asked for`;
    case "invalid_format":
      return "not in the form asked for";
    case "invalid_value":
      return "not one of the values asked for";
    default:
      return "not valid";
  }
}
