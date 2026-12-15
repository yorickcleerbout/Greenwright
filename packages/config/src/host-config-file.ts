// The parts of the host config that touch files and the environment: writing
// the first config during `greenwright init`, and finding the private key.
import { homedir } from "node:os";
import { createNewFile, resolveHomePath, describeOpenError } from "./files.js";
import { parseHostConfig } from "./host-config.js";
import type { HostConfig } from "./host-config.js";
import type { ConfigResult } from "./result.js";
import { readFile } from "node:fs/promises";

/** Where `greenwright init` puts the host config, and the key unless told otherwise. */
export const DEFAULT_HOST_CONFIG_PATH = "~/.greenwright/config.yml";
export const DEFAULT_PRIVATE_KEY_PATH = "~/.greenwright/app.pem";
/** Where Greenwright keeps its memory of issues (a rebuildable cache, ADR-0007). */
export const DEFAULT_STORE_PATH = "~/.greenwright/state.db";

/**
 * The text of a first host config, with Greenwright's starting values written
 * out in full (the host config has no hidden defaults) and comments that
 * explain them. parseHostConfig accepts everything this produces.
 */
export function renderHostConfig(settings: { readonly appId: number; readonly clientId?: string; readonly privateKeyPath: string }): string {
  return [
    "# Greenwright host config: the ceiling for every repository this machine serves.",
    "# Written by `greenwright init`. Repo configs can only make these values stricter.",
    "version: 1",
    "",
    "github:",
    `  app_id: ${settings.appId}`,
    // The client ID names the App in its JWTs, as GitHub recommends; it is
    // checked by the schema, so it is written as it is.
    ...(settings.clientId === undefined ? [] : [`  client_id: ${settings.clientId}`]),
    // JSON.stringify writes a double-quoted string with escapes, which is
    // also valid YAML: any path (spaces, colons, quotes, #) stays intact.
    `  private_key_path: ${JSON.stringify(settings.privateKeyPath)}`,
    "",
    "# Per issue: tokens sent to and from models, money spent on them, and wall-clock time.",
    "limits:",
    "  max_tokens_per_issue: 3000000",
    "  max_cost_usd_per_issue: 40",
    "  max_runtime_minutes: 90",
    "",
    "gates:",
    "  spec_approval: true",
    "",
    "tdd:",
    "  enforce: strict",
    "",
    "policy:",
    "  protected_paths: []",
    "",
    "# The models this machine may use, with their prices in US dollars per million",
    "# tokens from the provider's pricing page; without them, no agent runs. Where a",
    "# provider has several cache-write prices, give the highest. Each agent uses one of",
    "# these models. For example:",
    "#",
    "# models:",
    "#   claude-haiku-5-5:",
    "#     provider: anthropic",
    "#     prices: { input: 0.10, output: 0.50, cache_write: 0.20, cache_read: 0.01 }",
    "#     long_context: { above_input_tokens: 100000, input: 0.50, output: 2.50, cache_write: 1, cache_read: 0.05 }",
    "# agents:",
    "#   intake: { model: claude-haiku-5-5 }",
    "#   spec_writer: { model: claude-haiku-5-5 }",
    "#   planner: { model: claude-haiku-5-5 }",
    "#   builder: { model: claude-haiku-5-5 }",
    "#   reviewer: { model: claude-haiku-5-5 }",
    "",
    "# Once every agent has a model, watch runs the model proxy and the egress proxy",
    "# on this Node.js image, pinned by digest (podman image inspect --format",
    "# \"{{.Digest}}\" docker.io/library/node:24-alpine). For example:",
    "#",
    "# proxies:",
    "#   image: docker.io/library/node@sha256:<the 64 hexadecimal digits>",
    "",
    "# The repositories this machine serves, for example:",
    "#   acme/shop:",
    "#     allowed_providers: [anthropic]",
    "repos: {}",
    "",
  ].join("\n");
}

/**
 * Saves a first host config, for `greenwright init`. Never replaces an
 * existing one. Never throws: every outcome is a ConfigResult with the path.
 */
export async function writeNewHostConfig(
  configuredPath: string,
  text: string,
  options: { readonly home?: string } = {},
): Promise<ConfigResult<string>> {
  const path = resolveHomePath(configuredPath, options.home ?? homedir());
  if (path === undefined) {
    return { ok: false, errors: [{ path: "", message: `"${configuredPath}" must be an absolute path or start with ~/` }] };
  }

  // Only ever write a config that Greenwright will accept when it reads it back.
  const parsed = parseHostConfig(text);
  if (!parsed.ok) {
    return parsed;
  }

  // 0600 like the key: the config is not secret, but nobody else needs to read it.
  const error = await createNewFile(path, text, 0o600, "a host config");
  return error === undefined ? { ok: true, value: path } : { ok: false, errors: [{ path: "", message: error }] };
}

/** The environment variable that overrides github.private_key_path. */
export const PRIVATE_KEY_PATH_VARIABLE = "GREENWRIGHT_PRIVATE_KEY_PATH";

/**
 * The private key's path: the environment variable when it is set, otherwise
 * `configured` (from the host config, or the default during init). The
 * variable holds a *path*, never the key itself: environment variables are
 * easy to leak (other processes, crash reports, debugging output).
 */
export function privateKeyPathFrom(env: Readonly<Record<string, string | undefined>>, configured: string): string {
  const override = env[PRIVATE_KEY_PATH_VARIABLE];
  // An empty variable counts as unset: `VAR= greenwright ...` is a common way to clear one.
  return override !== undefined && override !== "" ? override : configured;
}


/** Reads and validates the host config file. Never throws. */
export async function readHostConfig(
  configuredPath: string = DEFAULT_HOST_CONFIG_PATH,
  options: { readonly home?: string } = {},
): Promise<ConfigResult<HostConfig>> {
  const path = resolveHomePath(configuredPath, options.home ?? homedir());
  if (path === undefined) {
    return { ok: false, errors: [{ path: "", message: `"${configuredPath}" must be an absolute path or start with ~/` }] };
  }

  let text: string;
  try {
    text = await readFile(path, "utf8");
  } catch (error) {
    const code = error instanceof Error && "code" in error ? error.code : undefined;
    const message = code === "ENOENT" ? `${path} does not exist; run greenwright init first` : describeOpenError(path, error);
    return { ok: false, errors: [{ path: "", message }] };
  }

  // parseHostConfig applies every rule from Step 7: size, YAML errors, aliases, schema.
  return parseHostConfig(text);
}