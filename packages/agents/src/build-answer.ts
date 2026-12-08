// The builder's answer (Section 5.4): the commit message for the changes the
// agent loop hands back. Accepted only in exactly the shape the instructions
// ask for, and only with the prefix that belongs to the phase, so a red
// commit always says it is one (Section 6.1).
import type { BuildPhase } from "./build-request.js";

/** The commit message, or why the answer was refused. The reason never repeats the model's text. */
export type BuildAnswer = { readonly ok: true; readonly value: { readonly message: string } } | { readonly ok: false; readonly error: string };

export function parseBuildAnswer(response: unknown, phase: BuildPhase): BuildAnswer {
  return { ok: false, error: "not implemented" };
}
