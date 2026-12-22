// What the build and review agents share: the frozen inputs of an approved
// spec (ADR-0005), and writing the issue's branch into a clone of its base
// (ADR-0002: read through the API, written as plain files, no git).
import { createHash } from "node:crypto";
import { readPlan, type PlannedTest } from "@greenwright/agents";
import type { CommittedFile, IssueBranch } from "@greenwright/github";
import { applyManifest } from "./apply-manifest.js";
import { readSpecComment } from "./spec-comment.js";

type Result<T> = { readonly ok: true; readonly value: T } | { readonly ok: false; readonly error: string };

/** The value of `result`, or a thrown error with its reason: the run fails, and can be retried. */
export function valueOf<T>(result: Result<T>): T {
  if (!result.ok) {
    throw new Error(result.error);
  }
  return result.value;
}

/** An approved spec, read back: SPEC.md and PLAN.md, the plan's tests, and the base commit it names. */
export interface ApprovedSpec {
  readonly files: { readonly spec: string; readonly plan: string };
  readonly tests: readonly PlannedTest[];
  readonly base: string;
}

/** The spec hash: SHA-256 over SPEC.md followed by PLAN.md (ADR-0005). */
export const hashOfSpec = ({ spec, plan }: ApprovedSpec["files"]): string =>
  createHash("sha256")
    .update(spec + plan, "utf8")
    .digest("hex");

/**
 * The approved spec, read back from the issue's spec comment, and only if it
 * hashes to `specHash`: never the issue thread, never an edited comment.
 * Throws with the reason otherwise.
 */
export async function readApprovedSpec(read: (number: number) => Promise<Result<string | undefined>>, number: number, specHash: string): Promise<ApprovedSpec> {
  const body = valueOf(await read(number));
  const files = body === undefined ? undefined : readSpecComment(body);
  if (files === undefined || hashOfSpec(files) !== specHash) {
    throw new Error(`the approved spec ${specHash.slice(0, 12)} is not in the spec comment any more; ask for a new one with /wright retry`);
  }
  const plan = readPlan(files.plan);
  if (plan === undefined || plan.base === undefined) {
    throw new Error("the approved PLAN.md names no base commit; ask for a new spec with /wright retry");
  }
  return { files, tests: plan.tests, base: plan.base };
}

/**
 * Writes the files `branch` changes against its base into `workspace`, a
 * clone of that base: read at the branch's head through the API, written as
 * plain files (no links), and removed ones deleted. Throws with the reason.
 */
export async function writeBranchFiles(
  readFiles: (commit: string, paths: readonly string[]) => Promise<Result<readonly CommittedFile[]>>,
  workspace: string,
  branch: IssueBranch,
): Promise<void> {
  const written = valueOf(
    await readFiles(
      branch.head,
      branch.changed.filter((file) => !file.removed).map((file) => file.path),
    ),
  );
  const removed = branch.changed.filter((file) => file.removed).map((file) => ({ path: file.path, deleted: true as const }));
  valueOf(await applyManifest(workspace, { message: "the branch's head", files: [...written, ...removed] }));
}
