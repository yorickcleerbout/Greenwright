// The diff policy (Section 8.6): what a commit from a sandbox may change.
// Every manifest is checked here before it is verified, and again before it
// is committed. A manifest that breaks the policy is refused whole, with
// every reason, never trimmed to the part that passes.
//
// - Protected paths stay as they are, written or deleted: CI (.github/
//   workflows and actions), Greenwright's own config, code owners, submodules
//   and git attributes (which can switch on filters in a CI checkout), and the
//   repository's own policy.protected_paths. Only .greenwright/runs/<issue>/,
//   the run's own notes, is open to it.
// - Lockfiles change only through a dependency install (Section 8.7), never
//   from the builder directly.
// - Only text: binary content, or text that is not valid Unicode, is refused.
// - No secrets: any line that looks like a credential refuses the commit
//   (secrets.ts).
// Pure: no I/O, never throws.
import { matchesGlob } from "./glob.js";
import type { Manifest } from "./manifest.js";
import { findSecrets } from "./secrets.js";

/** What is always protected; a repository's policy.protected_paths come on top. */
export const DEFAULT_PROTECTED_PATHS: readonly string[] = [
  ".github/workflows/**",
  ".github/actions/**",
  ".greenwright/**",
  "CODEOWNERS",
  ".gitmodules",
  ".gitattributes",
];

/** The lockfiles of npm, pnpm and Yarn, in any folder. */
const LOCKFILES = new Set(["package-lock.json", "npm-shrinkwrap.json", "pnpm-lock.yaml", "yarn.lock"]);

/** What a manifest is checked against. */
export interface DiffPolicy {
  /** The issue the run is for: its own folder, .greenwright/runs/<issue>/, is not protected. */
  readonly issue: number;
  /**
   * The protected paths of the host and the repository, merged. The defaults
   * (DEFAULT_PROTECTED_PATHS) are always added by checkManifest itself: a
   * caller cannot leave them out, as watch once did.
   */
  readonly protectedPaths: readonly string[];
}

/** A surrogate without its other half: text that cannot be written as UTF-8. */
const LONE_SURROGATE = /[\ud800-\udbff](?![\udc00-\udfff])|(?<![\ud800-\udbff])[\udc00-\udfff]/u;

/** Every reason `manifest` breaks `policy`, in the order of its files; none means it may go on. */
export function checkManifest(manifest: Manifest, policy: DiffPolicy): readonly string[] {
  const problems: string[] = [];
  const ownRun = `.greenwright/runs/${policy.issue}/**`;
  // The defaults first, so a path both lists protect is named by its default.
  const protectedPaths = [...DEFAULT_PROTECTED_PATHS, ...policy.protectedPaths.filter((glob) => !DEFAULT_PROTECTED_PATHS.includes(glob))];
  for (const file of manifest.files) {
    const { path } = file;
    const protectedBy = protectedPaths.find((glob) => matchesGlob(path, glob) && !(glob === ".greenwright/**" && matchesGlob(path, ownRun)));
    if (protectedBy !== undefined) {
      problems.push(`${path} is protected (${protectedBy})`);
      continue;
    }
    const name = path.split("/").at(-1)?.toLowerCase() ?? "";
    if (LOCKFILES.has(name)) {
      problems.push(`${path} is a lockfile: only a dependency install may change it`);
      continue;
    }
    if ("content" in file) {
      if (file.content.includes("\u0000")) {
        problems.push(`${path} is a binary file`);
      } else if (LONE_SURROGATE.test(file.content)) {
        problems.push(`${path} is not valid text`);
      }
    }
  }
  return [...problems, ...findSecrets(manifest)];
}
