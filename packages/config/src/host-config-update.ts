// Changing the host config after `greenwright init`: listing a repository.
// The file is only ever replaced as a whole, with a valid config.
import { randomBytes } from "node:crypto";
import { readFile, rename, rm } from "node:fs/promises";
import { homedir } from "node:os";
import { createNewFile, describeOpenError, resolveHomePath } from "./files.js";
import { listRepoInHostConfig, type Provider } from "./repo-listing.js";
import type { ConfigResult } from "./result.js";

/**
 * Lists `repo` in the host config file.
 *
 * Stub: changes nothing.
 */
export async function addRepoToHostConfig(
  _configuredPath: string,
  _repo: string,
  _providers: readonly Provider[],
  _options: { readonly home?: string } = {},
): Promise<ConfigResult<{ readonly added: boolean }>> {
  return { ok: false, errors: [{ path: "", message: "not implemented yet" }] };
}