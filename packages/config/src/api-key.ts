// The Anthropic API key, for the model proxy. It comes from the environment
// (ANTHROPIC_API_KEY, for secret managers and CI) or from a private file in
// ~/.greenwright, checked like the GitHub App's private key. It is never read
// from the host config itself, and never from a repository.
import type { KeyFileOptions } from "./key-file.js";
import type { ConfigResult } from "./result.js";

/** Where the key file lives. */
export const DEFAULT_ANTHROPIC_KEY_PATH = "~/.greenwright/anthropic.key";
/** The environment variable that, when set, wins over the file. */
export const ANTHROPIC_KEY_VARIABLE = "ANTHROPIC_API_KEY";

/** The key, and where it came from (for messages; never the key itself). */
export interface ApiKey {
  readonly key: string;
  readonly source: "environment" | "file";
}

/**
 * Reads the Anthropic API key.
 *
 * Stub: finds none.
 */
export async function readAnthropicKey(
  _env: Readonly<Record<string, string | undefined>>,
  _options: KeyFileOptions = {},
): Promise<ConfigResult<ApiKey>> {
  return { ok: false, errors: [{ path: "", message: "not implemented yet" }] };
}