// Changing the host config after `greenwright init`: listing a repository,
// and taking one out. The file is only ever replaced as a whole, with a
// valid config, and on Windows also while another program, such as
// `greenwright start`, has it open for a moment.
import { randomBytes } from "node:crypto";
import { readFile, rename, rm } from "node:fs/promises";
import { homedir } from "node:os";
import { createNewFile, describeOpenError, resolveHomePath } from "./files.js";
import { listRepoInHostConfig, unlistRepoInHostConfig, type Provider } from "./repo-listing.js";
import type { ConfigResult } from "./result.js";

/** Where the host config is, and how its file is renamed: Node's rename unless given (tests give one that refuses at first). */
export interface HostConfigEditOptions {
  readonly home?: string;
  readonly rename?: (from: string, to: string) => Promise<void>;
  /** Waits between attempts to rename: a timer unless given (tests give one that only records). */
  readonly sleep?: (ms: number) => Promise<void>;
}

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
  options: HostConfigEditOptions = {},
): Promise<ConfigResult<{ readonly added: boolean }>> {
  const edited = await editHostConfig(configuredPath, options, (text) => {
    const listed = listRepoInHostConfig(text, repo, providers);
    return listed.ok ? { ok: true, value: { text: listed.value.text, changed: listed.value.added } } : listed;
  });
  return edited.ok ? { ok: true, value: { added: edited.value.changed } } : edited;
}

/**
 * Takes `repo` out of the host config file (in any case), keeping its
 * comments and every other repository, replaced in one step as above.
 * `removed` is false, and the file untouched, when it was not listed.
 * Never throws.
 */
export async function removeRepoFromHostConfig(
  configuredPath: string,
  repo: string,
  options: HostConfigEditOptions = {},
): Promise<ConfigResult<{ readonly removed: boolean }>> {
  const edited = await editHostConfig(configuredPath, options, (text) => {
    const unlisted = unlistRepoInHostConfig(text, repo);
    return unlisted.ok ? { ok: true, value: { text: unlisted.value.text, changed: unlisted.value.removed } } : unlisted;
  });
  return edited.ok ? { ok: true, value: { removed: edited.value.changed } } : edited;
}

/**
 * Reads the host config, has `edit` change its text, and, when it changed,
 * replaces the file in one step: the new text goes to a new private file
 * with a random name next to it (rename only replaces in one step within one
 * file system), which is then renamed over the old one.
 */
async function editHostConfig(
  configuredPath: string,
  options: HostConfigEditOptions,
  edit: (text: string) => ConfigResult<{ readonly text: string; readonly changed: boolean }>,
): Promise<ConfigResult<{ readonly changed: boolean }>> {
  const fail = (message: string): ConfigResult<{ readonly changed: boolean }> => ({ ok: false, errors: [{ path: "", message }] });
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

  const edited = edit(text);
  if (!edited.ok) {
    return edited;
  }
  if (!edited.value.changed) {
    return { ok: true, value: { changed: false } };
  }

  const temporary = `${path}.${randomBytes(6).toString("hex")}.tmp`;
  const error = await createNewFile(temporary, edited.value.text, 0o600, "a host config");
  if (error !== undefined) {
    return fail(error);
  }
  const renamed = await renameTryingAgain(
    temporary,
    path,
    options.rename ?? rename,
    options.sleep ?? ((ms) => new Promise((resolve) => setTimeout(resolve, ms))),
  );
  if (renamed !== undefined) {
    await rm(temporary, { force: true });
    return fail(describeOpenError(path, renamed));
  }
  return { ok: true, value: { changed: true } };
}

/**
 * The refusals Windows gives for a while when another program has the file
 * open (greenwright start reading the host config, say, or an antivirus
 * scanning it): EPERM, EACCES and EBUSY. Elsewhere they last, and trying
 * again only costs the waits below.
 */
const FOR_A_MOMENT = new Set(["EPERM", "EACCES", "EBUSY"]);

/**
 * The waits between attempts: about ten seconds in all. A virus scanner
 * (Defender on a CI runner, say) can hold a file it has just seen written
 * for seconds; graceful-fs tries for up to a minute for the same reason.
 */
const RENAME_WAITS_MS = [50, 100, 200, 400, 800, 1600, 3200, 3200];

/**
 * Renames `from` to `to`, trying again after each wait while the system
 * refuses for a moment. Returns undefined once renamed, or the last error.
 */
async function renameTryingAgain(
  from: string,
  to: string,
  renameFile: (from: string, to: string) => Promise<void>,
  sleep: (ms: number) => Promise<void>,
): Promise<unknown> {
  for (let attempt = 0; ; attempt += 1) {
    try {
      await renameFile(from, to);
      return undefined;
    } catch (error) {
      const code = error instanceof Error && "code" in error ? error.code : undefined;
      const wait = RENAME_WAITS_MS[attempt];
      if (wait === undefined || typeof code !== "string" || !FOR_A_MOMENT.has(code)) {
        return error;
      }
      await sleep(wait);
    }
  }
}
