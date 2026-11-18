// Reading the arguments of `greenwright init`.
import { parseArgs } from "node:util";
import { isGitHubLogin, isLabelName, parseRepo, type AppOwner, type RepoRef, type Result } from "@greenwright/github";
import type { WatchOptions } from "./watch.js";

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


/** What `greenwright check` was asked to do. */
export interface CheckOptions {
  /** Also check that Greenwright can act on this repository. */
  readonly repo?: RepoRef;
}

/** Reads `greenwright check [--repo owner/name]`. Never throws. */
export function parseCheckArgs(args: readonly string[]): Result<CheckOptions> {
  let values: { repo?: string | undefined };
  try {
    ({ values } = parseArgs({ args: [...args], options: { repo: { type: "string" } }, strict: true, allowPositionals: false }));
  } catch (error) {
    return { ok: false, error: error instanceof Error ? error.message : String(error) };
  }
  if (values.repo === undefined) {
    return { ok: true, value: {} };
  }
  const repo = parseRepo(values.repo);
  return repo.ok ? { ok: true, value: { repo: repo.value } } : repo;
}


/** Polling more often than this gains nothing and only uses up GitHub's patience. */
const MIN_INTERVAL_SECONDS = 10;
const MAX_INTERVAL_SECONDS = 60 * 60;

/** Reads `greenwright watch --repo owner/name [--label wright] [--interval 60]`. Never throws. */
export function parseWatchArgs(args: readonly string[]): Result<WatchOptions> {
  let values: { repo?: string | undefined; label?: string | undefined; interval?: string | undefined };
  try {
    ({ values } = parseArgs({
      args: [...args],
      options: {
        repo: { type: "string" },
        label: { type: "string", default: "wright" },
        interval: { type: "string", default: "60" },
      },
      strict: true,
      allowPositionals: false,
    }));
  } catch (error) {
    return { ok: false, error: error instanceof Error ? error.message : String(error) };
  }

  if (values.repo === undefined) {
    return { ok: false, error: "give the repository to watch with --repo <owner/name>" };
  }
  const repo = parseRepo(values.repo);
  if (!repo.ok) {
    return repo;
  }

  const label = values.label ?? "wright";
  if (!isLabelName(label)) {
    return { ok: false, error: `"${label}" cannot be used as a label (at most 50 characters, no commas)` };
  }

  const interval = values.interval ?? "60";
  const seconds = /^\d+$/.test(interval) ? Number(interval) : Number.NaN;
  // Written as "not within the range" so that NaN (from "1e3" or "abc") is refused too (Step 5).
  if (!(seconds >= MIN_INTERVAL_SECONDS && seconds <= MAX_INTERVAL_SECONDS)) {
    return {
      ok: false,
      error: `--interval must be a whole number of seconds from ${MIN_INTERVAL_SECONDS} to ${MAX_INTERVAL_SECONDS}`,
    };
  }

  return { ok: true, value: { repo: repo.value, label, intervalMs: seconds * 1000 } };
}

/** Reads `greenwright repo add <owner/name>` (the words after "repo"). Never throws. */
export function parseRepoArgs(args: readonly string[]): Result<RepoRef> {
  const [subcommand, target, ...extra] = args;
  if (subcommand !== "add") {
    return { ok: false, error: `unknown repo command "${subcommand ?? ""}"; try: greenwright repo add <owner/name>` };
  }
  if (target === undefined || extra.length > 0) {
    return { ok: false, error: "give exactly one repository: greenwright repo add <owner/name>" };
  }
  return parseRepo(target);
}


/** Reads `greenwright sandbox test|test-egress --image <image>` (the words after "sandbox"). Never throws. */
export function parseSandboxArgs(args: readonly string[]): Result<{ readonly command: "test" | "test-egress"; readonly image: string }> {
  const [subcommand, ...rest] = args;
  if (subcommand !== "test" && subcommand !== "test-egress") {
    return {
      ok: false,
      error: `unknown sandbox command "${subcommand ?? ""}"; try: greenwright sandbox test --image <image@sha256:...> or greenwright sandbox test-egress --image <node-image@sha256:...>`,
    };
  }
  let values: { image?: string | undefined };
  try {
    ({ values } = parseArgs({ args: rest, options: { image: { type: "string" } }, strict: true, allowPositionals: false }));
  } catch (error) {
    return { ok: false, error: error instanceof Error ? error.message : String(error) };
  }
  if (values.image === undefined) {
    return { ok: false, error: "give the image to test with --image <image@sha256:...>" };
  }
  return { ok: true, value: { command: subcommand, image: values.image } };
}