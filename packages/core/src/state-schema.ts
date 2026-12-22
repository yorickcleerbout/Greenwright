// The shape of an IssueState, checked at run time. The store keeps states as
// JSON text on disk; whatever comes back is checked against this before use,
// because a file on disk can be damaged or edited by hand.
import { z } from "zod";
import type { IssueState } from "./state-machine.js";

const specHash = z.string().min(1);

/** A maintainer's revise notes, within the parser's limit (Step 2), and the spec they revise. */
const revision = z.strictObject({ notes: z.string().min(1).max(4000), specHash });

const workingState = z.discriminatedUnion("kind", [
  z.strictObject({ kind: z.literal("intake") }),
  z.strictObject({ kind: z.literal("baseline") }),
  z.strictObject({ kind: z.literal("spec-and-plan"), revision: revision.exactOptional() }),
  z.strictObject({ kind: z.literal("build"), specHash }),
  z.strictObject({ kind: z.literal("review"), specHash }),
]);

/** Every IssueState, as a zod schema. The type annotation makes the compiler check that the two match. */
export const IssueStateSchema: z.ZodType<IssueState> = z.discriminatedUnion("kind", [
  z.strictObject({ kind: z.literal("intake") }),
  // What intake told the author: the limits of intake's answer (Section 5.1).
  z.strictObject({ kind: z.literal("needs-info"), questions: z.array(z.string().min(1).max(300)).min(1).max(5).exactOptional() }),
  z.strictObject({ kind: z.literal("declined"), reason: z.string().min(1).max(500).exactOptional() }),
  z.strictObject({ kind: z.literal("baseline") }),
  z.strictObject({ kind: z.literal("blocked"), reason: z.string() }),
  z.strictObject({ kind: z.literal("spec-and-plan"), revision: revision.exactOptional() }),
  z.strictObject({ kind: z.literal("awaiting-spec-approval"), specHash }),
  z.strictObject({ kind: z.literal("build"), specHash }),
  z.strictObject({ kind: z.literal("review"), specHash }),
  z.strictObject({ kind: z.literal("awaiting-pr-approval"), specHash }),
  z.strictObject({ kind: z.literal("merged") }),
  z.strictObject({ kind: z.literal("failed"), from: workingState, reason: z.string() }),
  z.strictObject({ kind: z.literal("cancelled"), closedPull: z.number().int().positive().exactOptional() }),
]);
