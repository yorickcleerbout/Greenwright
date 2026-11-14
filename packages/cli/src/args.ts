// Reading the arguments of `greenwright init`.
import type { AppOwner, Result } from "@greenwright/github";

/** What `greenwright init` was asked to do. */
export interface InitOptions {
  /** Who will own the App. */
  readonly owner: AppOwner;
  /** The owner's GitHub name, for the App's name ("Greenwright (<login>)"). */
  readonly login: string;
}

/**
 * Reads `--user <login>` or `--org <organization>`.
 *
 * Stub: refuses all arguments.
 */
export function parseInitArgs(_args: readonly string[]): Result<InitOptions> {
  return { ok: false, error: "not implemented yet" };
}