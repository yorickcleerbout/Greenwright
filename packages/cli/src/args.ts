// Reading the arguments of `greenwright init`.
import type { ServiceCommand } from "./service.js";
import { isAbsolute, win32 } from "node:path";
import { parseArgs } from "node:util";
import { isGitHubLogin, isLabelName, parseRepo, type AppOwner, type RepoRef, type Result } from "@greenwright/github";
import type { WatchOptions } from "./watch.js";
import { DEFAULT_LABEL } from "./state-labels.js";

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

/** What `greenwright watch` was asked to do: watch's options, and where to keep a log. */
export interface WatchCommand extends WatchOptions {
  /** A file to append every line to, with its time: an absolute path, or one starting with `~/`. */
  readonly log?: string;
}

/** Reads `greenwright watch --repo owner/name [--label wright] [--interval 60]`. Never throws. */
export function parseWatchArgs(args: readonly string[]): Result<WatchCommand> {
  let values: { repo?: string | undefined; label?: string | undefined; interval?: string | undefined; log?: string | undefined };
  try {
    ({ values } = parseArgs({
      args: [...args],
      options: {
        repo: { type: "string" },
        label: { type: "string", default: DEFAULT_LABEL },
        interval: { type: "string", default: "60" },
        log: { type: "string" },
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

  const common = readCommon(values);
  return common.ok ? { ok: true, value: { repo: repo.value, ...common.value } } : common;
}

/**
 * The flags watch and start share: the trigger label, the interval and the
 * log, checked and with their defaults.
 */
function readCommon(values: { label?: string | undefined; interval?: string | undefined; log?: string | undefined }): Result<StartCommand> {
  const label = values.label ?? DEFAULT_LABEL;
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

  const options = { label, intervalMs: seconds * 1000 };
  if (values.log === undefined) {
    return { ok: true, value: options };
  }
  // Absolute on any system (/var/log/…, C:\Logs\…, \\server\share\…), or in the home folder.
  if (!(values.log.startsWith("~/") || isAbsolute(values.log) || win32.isAbsolute(values.log))) {
    return { ok: false, error: "--log takes an absolute path, or one starting with ~/ (a service's working folder is not yours to guess)" };
  }
  return { ok: true, value: { ...options, log: values.log } };
}

/** What `greenwright start` was asked to do: the trigger label, the time between polls, and where to keep a log. */
export interface StartCommand {
  /** The trigger label, the same in every repository. */
  readonly label: string;
  /** Time between each repository's polls while all is well. */
  readonly intervalMs: number;
  /** A file to append every line to, with its time: an absolute path, or one starting with `~/`. */
  readonly log?: string;
}

/** Reads `greenwright start [--label wright] [--interval 60] [--log <file>]`. Never throws. */
export function parseStartArgs(args: readonly string[]): Result<StartCommand> {
  let values: { label?: string | undefined; interval?: string | undefined; log?: string | undefined };
  try {
    // strict: start serves every repository the host config lists, so
    // --repo, which only watch takes, is refused rather than ignored.
    ({ values } = parseArgs({
      args: [...args],
      options: {
        label: { type: "string", default: DEFAULT_LABEL },
        interval: { type: "string", default: "60" },
        log: { type: "string" },
      },
      strict: true,
      allowPositionals: false,
    }));
  } catch (error) {
    return { ok: false, error: error instanceof Error ? error.message : String(error) };
  }
  return readCommon(values);
}

/** What `greenwright repo ...` was asked to do: list a repository on this machine, or take it off. */
export interface RepoCommand {
  readonly action: "add" | "remove";
  readonly repo: RepoRef;
}

/** Reads `greenwright repo add|remove <owner/name>` (the words after "repo"). Never throws. */
export function parseRepoArgs(args: readonly string[]): Result<RepoCommand> {
  const [action, target, ...extra] = args;
  if (action !== "add" && action !== "remove") {
    return { ok: false, error: `unknown repo command "${action ?? ""}"; try: greenwright repo add <owner/name>, or greenwright repo remove <owner/name>` };
  }
  if (target === undefined || extra.length > 0) {
    return { ok: false, error: `give exactly one repository: greenwright repo ${action} <owner/name>` };
  }
  const repo = parseRepo(target);
  return repo.ok ? { ok: true, value: { action, repo: repo.value } } : repo;
}

/** What `greenwright sandbox ...` was asked to do. */
export type SandboxCommand =
  | { readonly command: "test" | "test-egress"; readonly image: string }
  | {
      readonly command: "test-model";
      readonly image: string;
      readonly model?: string;
      readonly prices?: { readonly input: number; readonly output: number };
    };

/** A model name as providers write them. */
const MODEL_NAME = /^[A-Za-z0-9._:-]{1,100}$/;
/** A price in US dollars per million tokens: a plain decimal number. */
const PRICE = /^[0-9]{1,4}(\.[0-9]{1,6})?$/;

/** Reads `greenwright sandbox test|test-egress|test-model ...` (the words after "sandbox"). Never throws. */
export function parseSandboxArgs(args: readonly string[]): Result<SandboxCommand> {
  const [subcommand, ...rest] = args;
  if (subcommand !== "test" && subcommand !== "test-egress" && subcommand !== "test-model") {
    return {
      ok: false,
      error: `unknown sandbox command "${subcommand ?? ""}"; try: greenwright sandbox test, test-egress or test-model`,
    };
  }
  let values: { image?: string | undefined; model?: string | undefined; "input-price"?: string | undefined; "output-price"?: string | undefined };
  try {
    ({ values } = parseArgs({
      args: rest,
      options: {
        image: { type: "string" },
        model: { type: "string" },
        "input-price": { type: "string" },
        "output-price": { type: "string" },
      },
      strict: true,
      allowPositionals: false,
    }));
  } catch (error) {
    return { ok: false, error: error instanceof Error ? error.message : String(error) };
  }
  const modelOptions = subcommand === "test-model";
  if (!modelOptions && (values.model !== undefined || values["input-price"] !== undefined || values["output-price"] !== undefined)) {
    return { ok: false, error: "--model, --input-price and --output-price are only for greenwright sandbox test-model" };
  }
  if (values.image === undefined) {
    return { ok: false, error: "give the image to test with --image <image@sha256:...>" };
  }
  if (!modelOptions) {
    return { ok: true, value: { command: subcommand, image: values.image } };
  }

  // Without --model, the intake agent's model from the host config is used;
  // without prices, the model's prices from the host config.
  const model = values.model;
  if (model !== undefined && !MODEL_NAME.test(model)) {
    return { ok: false, error: "--model must be a model name, for example claude-haiku-5-5" };
  }
  const given = [values["input-price"], values["output-price"]];
  if (given.every((price) => price === undefined)) {
    return { ok: true, value: { command: "test-model", image: values.image, ...(model === undefined ? {} : { model }) } };
  }
  if (model === undefined) {
    return { ok: false, error: "give --model together with --input-price and --output-price" };
  }
  const prices: number[] = [];
  for (const option of ["input-price", "output-price"] as const) {
    const text = values[option] ?? "";
    const price = PRICE.test(text) ? Number(text) : Number.NaN;
    if (!(price > 0)) {
      return { ok: false, error: `give --input-price and --output-price together, as US dollars per million tokens, for example 1 or 0.25` };
    }
    prices.push(price);
  }
  const [input = 0, output = 0] = prices;
  return { ok: true, value: { command: "test-model", image: values.image, model, prices: { input, output } } };
}

/** Reads `greenwright service <install|uninstall|status> [--dry-run] [--label <name>] [--interval <seconds>]`. Never throws. */
export function parseServiceArgs(args: readonly string[]): Result<ServiceCommand> {
  const [action, ...rest] = args;
  if (action !== "install" && action !== "uninstall" && action !== "status") {
    return { ok: false, error: "say install, uninstall or status" };
  }
  let values: { "dry-run"?: boolean | undefined; label?: string | undefined; interval?: string | undefined };
  try {
    ({ values } = parseArgs({
      args: [...rest],
      options: { "dry-run": { type: "boolean" }, label: { type: "string" }, interval: { type: "string" } },
      strict: true,
      allowPositionals: false,
    }));
  } catch (error) {
    return { ok: false, error: error instanceof Error ? error.message : String(error) };
  }
  if (action === "status" && Object.keys(values).length > 0) {
    return { ok: false, error: "status takes no options" };
  }
  if (action !== "install" && (values.label !== undefined || values.interval !== undefined)) {
    return { ok: false, error: "only install takes --label and --interval" };
  }
  // Checked as start checks them, then passed on as given: the service runs start with them.
  const checked = readCommon({ label: values.label, interval: values.interval });
  if (!checked.ok) {
    return checked;
  }
  const startArgs = [
    ...(values.label === undefined ? [] : ["--label", values.label]),
    ...(values.interval === undefined ? [] : ["--interval", values.interval]),
  ];
  return { ok: true, value: { action, dryRun: values["dry-run"] === true, startArgs } };
}
