// Applying a commit manifest to the run's workspace (ADR-0002, Section 6.1),
// so the verifier can run the tests on it and the builder's next phase can
// read it. The workspace is a clone of the repository, which its authors
// control, and the manifest comes from a model; both are untrusted. So the
// host writes only plain files, never through a link, and checks every path
// before it changes anything. What it changed can be undone exactly, for a
// commit the verifier refuses. No git runs here.
import { chmod, lstat, mkdir, readFile, rmdir, unlink, writeFile } from "node:fs/promises";
import { join } from "node:path";
import type { Manifest } from "@greenwright/policy";

/** The manifest applied: what each file held before (undefined: it did not exist), and how to put it all back. */
export interface AppliedManifest {
  readonly before: ReadonlyMap<string, string | undefined>;
  undo(): Promise<void>;
}

/** What is at a path, without following a link. */
async function kindOf(path: string): Promise<"missing" | "file" | "folder" | "link" | "other"> {
  try {
    const info = await lstat(path);
    return info.isSymbolicLink() ? "link" : info.isFile() ? "file" : info.isDirectory() ? "folder" : "other";
  } catch {
    return "missing";
  }
}

/** One step of putting things back. */
type Restore = () => Promise<void>;

/**
 * Applies `manifest` to the clone in `workspace`. Every path is checked
 * first, without following links: each folder on the way must be a real
 * folder (or not exist yet), a written file must be a regular file or new,
 * and a deleted one a regular file. Only then is anything written, so a
 * refused manifest leaves the workspace as it was. Never throws.
 */
export async function applyManifest(
  workspace: string,
  manifest: Manifest,
): Promise<{ readonly ok: true; readonly value: AppliedManifest } | { readonly ok: false; readonly error: string }> {
  // 1. Check every path, and read what each file holds now.
  const before = new Map<string, string | undefined>();
  const modes = new Map<string, number>();
  for (const file of manifest.files) {
    const segments = file.path.split("/");
    for (let end = 1; end < segments.length; end += 1) {
      const folder = segments.slice(0, end).join("/");
      const kind = await kindOf(join(workspace, ...segments.slice(0, end)));
      if (kind === "link") {
        return { ok: false, error: `${folder} is a link in the workspace: Greenwright writes nothing through a link` };
      }
      if (kind === "missing") break;
      if (kind !== "folder") {
        return { ok: false, error: `${folder} is not a folder in the workspace` };
      }
    }
    const target = join(workspace, ...segments);
    const kind = await kindOf(target);
    if (kind === "link") {
      return { ok: false, error: `${file.path} is a link in the workspace: Greenwright writes nothing through a link` };
    }
    if ("deleted" in file ? kind !== "file" : kind !== "file" && kind !== "missing") {
      return {
        ok: false,
        error: "deleted" in file ? `${file.path} cannot be deleted: it is not a file in the workspace` : `${file.path} is not a regular file in the workspace`,
      };
    }
    if (kind === "file") {
      before.set(file.path, await readFile(target, "utf8"));
      modes.set(file.path, (await lstat(target)).mode & 0o777);
    } else {
      before.set(file.path, undefined);
    }
  }

  // 2. Write, keeping what undoes each step, newest first.
  const restores: Restore[] = [];
  const undo = async () => {
    for (const restore of restores.splice(0).reverse()) {
      await restore().catch(() => {});
    }
  };
  try {
    for (const file of manifest.files) {
      const segments = file.path.split("/");
      const target = join(workspace, ...segments);
      const old = before.get(file.path);
      const oldMode = modes.get(file.path) ?? 0o644;
      if ("deleted" in file) {
        await unlink(target);
        restores.push(() => writeFile(target, old ?? "", { mode: oldMode }).then(() => chmod(target, oldMode)));
        continue;
      }
      // Folders the file needs, one at a time, so each new one can be removed again.
      for (let end = 1; end < segments.length; end += 1) {
        const folder = join(workspace, ...segments.slice(0, end));
        if ((await kindOf(folder)) === "missing") {
          await mkdir(folder);
          restores.push(() => rmdir(folder));
        }
      }
      const mode = file.mode === "100755" ? 0o755 : 0o644;
      await writeFile(target, file.content, { mode });
      await chmod(target, mode);
      restores.push(old === undefined ? () => unlink(target) : () => writeFile(target, old).then(() => chmod(target, oldMode)));
    }
  } catch (error) {
    await undo();
    return { ok: false, error: `could not apply the commit to the workspace: ${error instanceof Error ? error.message : String(error)}` };
  }
  return { ok: true, value: { before, undo } };
}
