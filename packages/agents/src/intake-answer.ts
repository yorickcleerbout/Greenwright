// The intake agent's answer (Section 5): accepted only in exactly the shape
// the instructions ask for, never guessed at. A model that was talked into
// something by the issue usually shows it in its answer's form; and whatever
// it says, only a verdict and short lines of plain text come out of here.
import { z } from "zod";
import { oneLine } from "./text.js";

/** What intake decided, with what the author should read: questions to answer, or why the issue was declined. */
export type IntakeDecision =
  | { readonly verdict: "actionable"; readonly summary: string }
  | { readonly verdict: "needs-info"; readonly summary: string; readonly questions: readonly string[] }
  | { readonly verdict: "declined"; readonly summary: string; readonly reason: string };

/** A decision, or why the answer was refused. The reason never repeats the model's text. */
export type IntakeAnswer = { readonly ok: true; readonly value: IntakeDecision } | { readonly ok: false; readonly error: string };

/** A line of text: cleaned, on one line, not empty, at most `max` characters. */
const line = (max: number) =>
  z
    .string()
    .transform(oneLine)
    .pipe(z.string().min(1).max(max));

const Decision = z.discriminatedUnion("verdict", [
  z.strictObject({ verdict: z.literal("actionable"), summary: line(300) }),
  z.strictObject({ verdict: z.literal("needs-info"), summary: line(300), questions: z.array(line(300)).min(1).max(5) }),
  z.strictObject({ verdict: z.literal("declined"), summary: line(300), reason: line(500) }),
]);

/** What the Messages API answers, as far as intake reads it. */
const Response = z.object({
  stop_reason: z.string().nullable(),
  content: z.array(z.object({ type: z.string(), text: z.string().optional() })),
});

/** The blocks in which a model shows its reasoning before it answers: read past, never as the answer. */
const REASONING = new Set(["thinking", "redacted_thinking"]);

/** One JSON object, alone or in a single ```json block, as models like to write it. */
const FENCED = /^```(?:json)?\n([\s\S]*)\n```$/;

/** Reads the model's answer. Never throws. */
export function parseIntakeAnswer(response: unknown): IntakeAnswer {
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

  const text = blocks.map((block) => block.text).join("").trim();

  const json = (FENCED.exec(text)?.[1] ?? text).trim();
  if (!json.startsWith("{") || !json.endsWith("}")) {
    return { ok: false, error: "the model's answer is not one JSON object" };
  }
  let value: unknown;
  try {
    value = JSON.parse(json);
  } catch {
    return { ok: false, error: "the model's answer is not one JSON object" };
  }

  const decision = Decision.safeParse(value);
  if (!decision.success) {
    // Where the answer is wrong, never what it says.
    const where = decision.error.issues[0]?.path.join(".") || "the answer";
    return { ok: false, error: `the model's answer is not in the expected form (at ${where})` };
  }
  return { ok: true, value: decision.data };
}