// Changing the host config after `greenwright init`: listing a repository.
// The file is only ever replaced as a whole, with a valid config.
import { randomBytes } from "node:crypto";
import { readFile, rename, rm } from "node:fs/promises";
import { homedir } from "node:os";
import { createNewFile, describeOpenError, resolveHomePath } from "./files.js";
import { listRepoInHostConfig, type Provider } from "./repo-listing.js";
import type { ConfigResult } from "./result.js";

/**
 * Lists `repo` in the host config file, keeping its comments. The file is
 * replaced in one step: the new text is written to a new private file next
 * to it, which is then renamed over the old one, so the config is never
 * half-written, not even after a crash. Never throws.
 */
export async function addRepoToHostConfig(
  configuredPath: string,
  repo: string,
  providers: readonly Provider[],
  options: { readonly home?: string } = {},
): Promise<ConfigResult<{ readonly added: boolean }>> {
  const fail = (message: string): ConfigResult<{ readonly added: boolean }> => ({ ok: false, errors: [{ path: "", message }] });
  const path = resolveHomePath(configuredPath, options.home ?? homedir());
  if (path === undefined) {
    return fail(`"${configuredPath}" must be an absolute path or start with ~/`);
  }

  let text: string;
  try {
    text = await readFile(path, "utf8");
  } catch (error) {
    const code = error instanceof Error && "code" in error ? error.code : undefined;
    return fail(code === "ENOENT" ? `${path} does not exist; run greenwright init first` : describeOpenError(path, error));
  }

  const listed = listRepoInHostConfig(text, repo, providers);
  if (!listed.ok) {
    return listed;
  }
  if (!listed.value.added) {
    return { ok: true, value: { added: false } };
  }

  // A new file with a random name in the same directory (rename only replaces
  // in one step within one file system), created private and never reused.
  const temporary = `${path}.${randomBytes(6).toString("hex")}.tmp`;
  const error = await createNewFile(temporary, listed.value.text, 0o600, "a host config");
  if (error !== undefined) {
    return fail(error);
  }
  try {
    await rename(temporary, path);
  } catch (renameError) {
    await rm(temporary, { force: true });
    return fail(describeOpenError(path, renameError));
  }
  return { ok: true, value: { added: true } };
}

export async function removeRepoFromHostConfig(
  _configuredPath: string,
  _repo: string,
  _options: { readonly home?: string } = {},
): Promise<ConfigResult<{ readonly removed: boolean }>> {
  return { ok: true, value: { removed: false } };
}
