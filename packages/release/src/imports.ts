// The workspace's packages import each other by name ("@greenwright/config").
// In the published package they all live under lib/, so each such import is
// rewritten to a relative path. Nothing else in the code is touched.
import { posix } from "node:path";

/** The rewritten code, or why it could not be rewritten. */
export type RewriteResult = { readonly ok: true; readonly code: string } | { readonly ok: false; readonly error: string };

/**
 * `code`, from the file at `from`, with every import of a workspace package
 * pointing at its file in the published package. `targets` maps each
 * specifier ("@greenwright/config", "@greenwright/platform/testing") to its
 * path; both paths are relative to the package's root, with "/". Never throws.
 *
 * Stub: changes nothing.
 */
export function rewriteWorkspaceImports(code: string, from: string, targets: Readonly<Record<string, string>>): RewriteResult {
  void from;
  void targets;
  void posix;
  return { ok: true, code };
}
