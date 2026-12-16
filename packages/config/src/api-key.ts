// The Anthropic API key, for the model proxy. It comes from the environment
// (ANTHROPIC_API_KEY, for secret managers and CI) or from a private file in
// ~/.greenwright, checked like the GitHub App's private key. It is never read
// from the host config itself, and never from a repository.
import { homedir } from "node:os";
import { readPrivateFile, resolveHomePath } from "./files.js";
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

/** One line of printable characters without spaces: what an API key looks like, and all the proxy accepts. */
const API_KEY = /^[\x21-\x7e]{20,256}$/;
/** A key is well under 1 KB. */
const MAX_KEY_FILE_SIZE = 1024;

/**
 * Reads the Anthropic API key: from ANTHROPIC_API_KEY when it is set, else
 * from ~/.greenwright/anthropic.key. No error ever contains the key, or a
 * part of it. Never throws.
 */
export async function readAnthropicKey(env: Readonly<Record<string, string | undefined>>, options: KeyFileOptions = {}): Promise<ConfigResult<ApiKey>> {
  const fail = (path: string, message: string): ConfigResult<ApiKey> => ({ ok: false, errors: [{ path, message }] });

  const fromEnvironment = env[ANTHROPIC_KEY_VARIABLE];
  if (fromEnvironment !== undefined && fromEnvironment !== "") {
    return API_KEY.test(fromEnvironment)
      ? { ok: true, value: { key: fromEnvironment, source: "environment" } }
      : fail(ANTHROPIC_KEY_VARIABLE, "is not an API key (one line of printable characters, without spaces)");
  }

  const path = resolveHomePath(DEFAULT_ANTHROPIC_KEY_PATH, options.home ?? homedir());
  if (path === undefined) {
    return fail(DEFAULT_ANTHROPIC_KEY_PATH, "the home directory is not an absolute path");
  }
  const read = await readPrivateFile(path, "an API key", MAX_KEY_FILE_SIZE, options.uid ?? process.getuid?.());
  if (!read.ok) {
    return read.message.endsWith("does not exist")
      ? fail(path, `no Anthropic API key: set ${ANTHROPIC_KEY_VARIABLE}, or save the key in ${path} (chmod 600)`)
      : fail(path, read.message);
  }
  // A trailing line break is how most editors and `echo` end a file.
  const key = read.text.replace(/\r?\n$/, "");
  return API_KEY.test(key)
    ? { ok: true, value: { key, source: "file" } }
    : fail(path, "does not contain an API key (one line of printable characters, without spaces)");
}
