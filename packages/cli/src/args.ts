// Reading the arguments of `greenwright init`.
import { parseArgs } from "node:util";
import { isGitHubLogin, type AppOwner, type Result } from "@greenwright/github";

/** What `greenwright init` was asked to do. */
export interface InitOptions {
  /** Who will own the App. */
  readonly owner: AppOwner;
  /** The owner's GitHub name, for the App's name ("Greenwright (<login>)"). */
  readonly login: string;
}

/** Reads `--user <login>` or `--org <organization>`. Never throws. */
export function parseInitArgs(args: readonly string[]): Result<InitOptions> {
  let values: { user?: string | undefined; org?: string | undefined };
  try {
    // Node's own argument parser. strict: unknown options and stray words are
    // errors, so a typo like --usr is reported instead of silently ignored.
    ({ values } = parseArgs({
      args: [...args],
      options: { user: { type: "string" }, org: { type: "string" } },
      strict: true,
      allowPositionals: false,
    }));
  } catch (error) {
    return { ok: false, error: error instanceof Error ? error.message : String(error) };
  }

  const { user, org } = values;
  if ((user === undefined) === (org === undefined)) {
    return { ok: false, error: "give exactly one of --user <your-github-login> or --org <organization>" };
  }

  const login = user ?? org ?? "";
  if (!isGitHubLogin(login)) {
    return { ok: false, error: `"${login}" is not a valid GitHub name` };
  }

  const owner: AppOwner = org === undefined ? { kind: "user" } : { kind: "organization", name: org };
  return { ok: true, value: { owner, login } };
}